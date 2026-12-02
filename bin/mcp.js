#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const tasks = require("./tasks.js");

const PKG = require("../package.json");
const { tools, incrementUsage } = require("./tasks.js");
const { findContext } = require("./find.js");
const MAX_STEPS = 8;
const MAX_TITLE = 80;
const MAX_NOTE = 200;

// ---------- project root ----------
const argv = process.argv.slice(2);
let cwdFlag = null;
for (const a of argv) {
  if (a.startsWith("--cwd=")) cwdFlag = a.slice(6);
}
const projectRoot = cwdFlag || process.env.POSSUM_PROJECT || process.cwd();

let clientAgent = null;

// ---------- stdio JSON-RPC ----------
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function errorResponse(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function successResponse(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function stepTotal() {
  const cur = tasks.getCurrent(projectRoot);
  return cur.ok && cur.task ? cur.task.steps.length : 0;
}

function trackUsage(replyChars) {
  const cur = tasks.getCurrent(projectRoot);
  if (cur.ok && cur.task) {
    const t = cur.task;
    t.usage.calls += 1;
    t.usage.replyChars += replyChars;
    try { tasks.writeJsonAtomic(tasks.taskPath(projectRoot, t.id), t); } catch { }
  }
}

// ---------- tool handlers ----------
function handleTaskPlan(args) {
  if (!args || typeof args.goal !== "string" || !args.goal.trim()) throw new Error("goal is required for task_plan");
  if (!Array.isArray(args.steps)) throw new Error("steps is required for task_plan");
  if (args.steps.length > MAX_STEPS) throw new Error("Max 8 steps. Group related steps and call task_plan again.");
  for (const s of args.steps) {
    if (typeof s !== "string") throw new Error("each step must be a string");
    if (s.length > MAX_TITLE) throw new Error("Step titles must be 80 characters or less.");
  }
  const task = tasks.newTask(projectRoot, args.goal, args.steps.join(";"), false);
  const agent = clientAgent || "unknown";
  const stepsList = task.steps.map(s => `  ${s.n}. ${s.title}`).join("\n");
  return `Task ${task.id} active. Goal: ${task.goal}\n${stepsList}\nAgent: ${agent}`;
}

function handleTaskNext() {
  const cur = tasks.getCurrent(projectRoot);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
    }
    throw new Error("No active task. Call task_plan first.");
  }
  const t = cur.task;
  if (t.status !== "active") throw new Error("No active task. Call task_plan first.");
  const doing = t.steps.find(s => s.status === "doing");
  let result;
  if (doing) {
    result = `Resumed from ${doing.agent || "?"}. Check git diff first.\nStep ${doing.n}/${t.steps.length}: ${doing.title}`;
  } else {
    const step = tasks.nextStep(projectRoot, clientAgent, false);
    const agent = step.agent || clientAgent || "unknown";
    result = `Step ${step.n}/${t.steps.length}: ${step.title} (agent: ${agent})`;
  }
  const ctx = tasks.contextLines(t);
  return ctx ? `${result}\n${ctx}` : result;
}

function handleTaskDone(args) {
  const cur = tasks.getCurrent(projectRoot);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
    }
    throw new Error("No active task. Call task_plan first.");
  }
  const t = cur.task;
  if (t.status !== "active") throw new Error("No active task. Call task_plan first.");
  const curStep = t.steps.find(s => s.status === "doing");
  if (!curStep) throw new Error("No step in progress. Call task_next first.");
  const stepNum = curStep.n;
  const note = args && typeof args.note === "string" ? args.note : null;
  const next = tasks.doneStep(projectRoot, note, clientAgent || undefined, false);
  if (!next) return `Task complete (${t.steps.length}/${t.steps.length}).`;
  return `Step ${stepNum} done. Next: Step ${next.n}/${t.steps.length}: ${next.title}`;
}

function handleTaskStatus() {
  return tasks.taskStatus(projectRoot);
}

function handleFindContext(args) {
  if (!args || typeof args.query !== "string") throw new Error("query is required for find_context");
  return findContext(projectRoot, args.query, { top: 8, ranges: 3, json: false });
}

// ---------- method dispatch ----------
async function handleMessage(line) {
  let msg;
  try { msg = JSON.parse(line); }
  catch { errorResponse(null, -32700, "Parse error"); return; }

  if (!msg || typeof msg !== "object") { errorResponse(null, -32700, "Invalid JSON"); return; }
  if (msg.jsonrpc !== "2.0") { errorResponse(msg.id, -32600, "Invalid Request"); return; }

  // Notifications (no id) - no reply
  if (!msg.id) {
    if (msg.method === "notifications/initialized") return;
    return;
  }

  if (msg.method === "initialize") {
    const params = msg.params || {};
    clientAgent = (params.clientInfo && params.clientInfo.name) || null;
    successResponse(msg.id, {
      protocolVersion: params.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "possumagent", version: PKG.version },
    });
    return;
  }

  if (msg.method === "ping") { successResponse(msg.id, {}); return; }

  if (msg.method === "tools/list") {
    successResponse(msg.id, { tools });
    return;
  }

  if (msg.method === "tools/call") {
    const params = msg.params || {};
    const name = params.name;
    const args = params.arguments || {};
    let result;
    try {
      if (name === "task_plan") result = handleTaskPlan(args);
      else if (name === "task_next") result = handleTaskNext();
      else if (name === "task_done") result = handleTaskDone(args);
      else if (name === "task_status") result = handleTaskStatus();
      else if (name === "find_context") result = handleFindContext(args);
      else {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `Unknown tool: ${name}` } });
        return;
      }
      trackUsage(Buffer.byteLength(String(result)));
      successResponse(msg.id, { content: [{ type: "text", text: result }], isError: false });
    } catch (e) {
      successResponse(msg.id, { content: [{ type: "text", text: e.message }], isError: true });
    }
    return;
  }

  errorResponse(msg.id, -32601, `Method not found: ${msg.method}`);
}

// ---------- stdin loop ----------
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (line.trim()) handleMessage(line);
});
rl.on("close", () => process.exit(0));

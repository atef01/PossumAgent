#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const tasks = require("./tasks.js");

const PKG = require("../package.json");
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

// ---------- tool definitions (one-line descriptions) ----------
const tools = [
  {
    name: "task_plan",
    description: "Create and activate a task. Reject more than 8 steps (error says: group steps) and titles over 80 chars.",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string" },
        steps: { type: "array", items: { type: "string" } },
      },
      required: ["goal", "steps"],
    },
  },
  {
    name: "task_next",
    description: "Return the current step, or start the next todo one. If a step is already doing, return it with a short line.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "task_done",
    description: "Finish the current step, save agent/time/note/git snapshot, then return the next step in the same reply.",
    inputSchema: {
      type: "object",
      properties: { note: { type: "string" } },
    },
  },
  {
    name: "task_status",
    description: "Compact status: goal, done count, last 2 notes, current step, remaining titles (max 5), changed files (max 8).",
    inputSchema: { type: "object", properties: {} },
  },
];

const toolsListPayload = JSON.stringify({ tools });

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
  if (!args || typeof args.goal !== "string" || !args.goal.trim()) throw new Error("goal is required");
  if (!Array.isArray(args.steps)) throw new Error("steps is required (array of strings)");
  if (args.steps.length > MAX_STEPS) throw new Error("group steps");
  for (const s of args.steps) {
    if (typeof s !== "string") throw new Error("each step must be a string");
    if (s.length > MAX_TITLE) throw new Error(`title too long (>${MAX_TITLE} chars)`);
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
    throw new Error("no active task");
  }
  const t = cur.task;
  if (t.status !== "active") throw new Error("no active task");
  const doing = t.steps.find(s => s.status === "doing");
  if (doing) {
    return `Resumed from ${doing.agent || "?"}. Check git diff first.\nStep ${doing.n}/${t.steps.length}: ${doing.title}`;
  }
  const step = tasks.nextStep(projectRoot, clientAgent, false);
  const agent = step.agent || clientAgent || "unknown";
  return `Step ${step.n}/${t.steps.length}: ${step.title} (agent: ${agent})`;
}

function handleTaskDone(args) {
  const cur = tasks.getCurrent(projectRoot);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
    }
    throw new Error("no active task");
  }
  const t = cur.task;
  if (t.status !== "active") throw new Error("no active task");
  const curStep = t.steps.find(s => s.status === "doing");
  if (!cur) throw new Error("no step in progress (doing) to finish");
  const note = args && typeof args.note === "string" ? args.note : null;
  const next = tasks.doneStep(projectRoot, note, clientAgent || undefined, false);
  if (!next) return `Task complete (${t.steps.length}/${t.steps.length}).`;
  return `Step ${cur.n} done. Next: Step ${next.n}/${t.steps.length}: ${next.title}`;
}

function handleTaskStatus() {
  return tasks.taskStatus(projectRoot);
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
      else throw new Error(`Unknown tool: ${name}`);
      trackUsage(Buffer.byteLength(String(result)));
      successResponse(msg.id, { content: [{ type: "text", text: result }], isError: false });
    } catch (e) {
      errorResponse(msg.id, -32603, e.message);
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

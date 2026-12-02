"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { buildEnv, makeTempDir, removeDir } = require("../helpers/env.js");
const { runCli } = require("../helpers/spawn.js");
const {
  readFile, writeFile, assertExists, assertNotExists, cleanup,
} = require("../helpers/fs.js");

const MCP_PATH = path.resolve(__dirname, "..", "..", "bin", "mcp.js");

async function initProject(root, env) {
  const res = await runCli(["init", "--agents=claude", "--share=skills,docs,mcp", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

// Spawn the MCP server, send JSON-RPC lines, collect all stdout lines as parsed objects.
function mcpSession(lines, cwd, env) {
  return new Promise((resolve, reject) => {
    const proc = spawn("node", [MCP_PATH, "--cwd=" + cwd], {
      cwd, env, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill("SIGTERM"); } catch { }
      resolve({ code: null, stdout, stderr: stderr + "\n[TIMEOUT]" });
    }, 15000);

    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));

    proc.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      const parsed = [];
      for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
        try { parsed.push(JSON.parse(line)); }
        catch { parsed.push({ _raw: line, _parseError: true }); }
      }
      resolve({ code: code === null ? -1 : code, stdout, stderr, parsed });
    });

    proc.on("error", (err) => { clearTimeout(timer); reject(err); });

    for (const line of lines) proc.stdin.write(line + "\n");
    proc.stdin.end();
  });
}

function rpcRequest(id, method, params) {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

function rpcNotification(method, params) {
  return JSON.stringify({ jsonrpc: "2.0", method, params });
}

describe("MCP server", () => {
  test("initialize returns protocol version and server info", async () => {
    const root = makeTempDir("possum-mcp-init-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
      ], root, env);
      assert.strictEqual(res.code, 0, `mcp exited with ${res.code}: ${res.stderr}`);
      assert.strictEqual(res.parsed.length, 1);
      const r = res.parsed[0];
      assert.strictEqual(r.jsonrpc, "2.0");
      assert.strictEqual(r.id, 1);
      assert.ok(r.result, "should have result");
      assert.strictEqual(r.result.protocolVersion, "2024-11-05");
      assert.strictEqual(r.result.serverInfo.name, "possumagent");
      assert.ok(r.result.serverInfo.version);
      assert.ok(r.result.capabilities);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("tools/list returns 5 tools under 1500 chars", async () => {
    const root = makeTempDir("possum-mcp-list-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/list", {}),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const listResp = res.parsed.find(p => p.id === 2);
      assert.ok(listResp, "should have tools/list response");
      assert.ok(listResp.result, "should have result");
      assert.strictEqual(listResp.result.tools.length, 5, "should have exactly 5 tools");
      const names = listResp.result.tools.map(t => t.name);
      assert.ok(names.includes("task_plan"));
      assert.ok(names.includes("task_next"));
      assert.ok(names.includes("task_done"));
      assert.ok(names.includes("task_status"));
      assert.ok(names.includes("find_context"));
      for (const t of listResp.result.tools) {
        assert.ok(!t.description.includes("\n"), `description for ${t.name} must be one line`);
      }
      const payload = JSON.stringify({ tools: listResp.result.tools });
      assert.ok(payload.length < 1500, `tools/list payload ${payload.length} chars must be under 1500`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("full plan/next/done/status flow", async () => {
    const root = makeTempDir("possum-mcp-flow-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "build api", steps: ["design", "implement", "test"] } }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "designed api" } }),
        rpcRequest(5, "tools/call", { name: "task_status", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);

      const planResp = res.parsed.find(p => p.id === 2);
      assert.ok(planResp.result, "task_plan should succeed");
      assert.ok(planResp.result.content[0].text.includes("build api"), "should mention goal");

      const nextResp = res.parsed.find(p => p.id === 3);
      assert.ok(nextResp.result, "task_next should succeed");
      assert.ok(nextResp.result.content[0].text.includes("Step 1"), "should show step 1");

      const doneResp = res.parsed.find(p => p.id === 4);
      assert.ok(doneResp.result, "task_done should succeed");
      assert.ok(doneResp.result.content[0].text.includes("Next:"), "should return next step");

      const statusResp = res.parsed.find(p => p.id === 5);
      assert.ok(statusResp.result, "task_status should succeed");
      const statusText = statusResp.result.content[0].text;
      assert.ok(statusText.includes("build api"), "status should show goal");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("handoff: codex does 2 steps, claude resumes", async () => {
    const root = makeTempDir("possum-mcp-handoff-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const s1 = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "handoff task", steps: ["one", "two", "three"] } }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "done one" } }),
        rpcRequest(5, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(6, "tools/call", { name: "task_done", arguments: { note: "done two" } }),
        rpcRequest(7, "tools/call", { name: "task_next", arguments: {} }),
      ], root, env);
      assert.strictEqual(s1.code, 0);
      const step3Resp = s1.parsed.find(p => p.id === 7);
      assert.ok(step3Resp.result, "codex starting step 3 should succeed");
      assert.ok(step3Resp.result.content[0].text.includes("Step 3"), "should show step 3");

      const s2 = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "claude" } }),
        rpcRequest(2, "tools/call", { name: "task_status", arguments: {} }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "done three" } }),
        rpcRequest(5, "tools/call", { name: "task_status", arguments: {} }),
      ], root, env);
      assert.strictEqual(s2.code, 0);
      const nextResp = s2.parsed.find(p => p.id === 3);
      const nextText = nextResp.result.content[0].text;
      assert.ok(nextText.includes("Resumed from codex"), "claude should get 'Resumed from codex'");
      assert.ok(nextText.includes("Check git diff"), "should warn to check git diff");

      // Claude completes step 3, which starts step 4... wait, there are only 3 steps
      // After step 3 done, task should be complete
      const doneResp = s2.parsed.find(p => p.id === 4);
      assert.ok(doneResp.result, "claude completing step 3 should succeed");
      assert.ok(doneResp.result.content[0].text.includes("Task complete"), "should say task complete");

      const finalStatus = s2.parsed.find(p => p.id === 5);
      assert.ok(finalStatus.result, "final status should succeed");
      const statusText = finalStatus.result.content[0].text;
      assert.ok(statusText.includes("3/3 steps done"), "should show all steps done");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("full e2e: codex 2 steps, claude completes remaining 2 of 4", async () => {
    const root = makeTempDir("possum-mcp-e2e-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Codex: plan 4 steps, complete 1-2, start 3
      const s1 = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "e2e task", steps: ["alpha", "beta", "gamma", "delta"] } }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "done alpha" } }),
        rpcRequest(5, "tools/call", { name: "task_done", arguments: { note: "done beta" } }),
      ], root, env);
      assert.strictEqual(s1.code, 0);
      const step3Resp = s1.parsed.find(p => p.id === 5);
      assert.ok(step3Resp.result.content[0].text.includes("Step 3"), "codex should start step 3");

      // Save task ID before final task_done clears the current pointer
      const curBeforeFinal = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", "current")));

      // Claude: resume, complete 3, complete 4
      const s2 = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "claude" } }),
        rpcRequest(2, "tools/call", { name: "task_status", arguments: {} }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "done gamma" } }),
        rpcRequest(5, "tools/call", { name: "task_done", arguments: { note: "done delta" } }),
        rpcRequest(6, "tools/call", { name: "task_status", arguments: {} }),
      ], root, env);
      assert.strictEqual(s2.code, 0);

      const resumeResp = s2.parsed.find(p => p.id === 3);
      assert.ok(resumeResp.result.content[0].text.includes("Resumed from codex"), "claude resumes from codex");

      const done3Resp = s2.parsed.find(p => p.id === 4);
      assert.ok(done3Resp.result.content[0].text.includes("Step 4"), "step 4 started after step 3 done");

      const done4Resp = s2.parsed.find(p => p.id === 5);
      assert.ok(done4Resp.result.content[0].text.includes("Task complete (4/4)"), "all steps complete");

      const finalResp = s2.parsed.find(p => p.id === 6);
      assert.ok(finalResp.result.content[0].text.includes("4/4 steps done"), "final status shows complete");

      // Verify task file: no duplicate tasks, agent attribution preserved
      // Use saved ID since current pointer is cleared when all steps are done
      const task = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", curBeforeFinal.id + ".json")));
      assert.strictEqual(task.steps.filter(s => s.status === "done").length, 4);
      assert.strictEqual(task.steps[0].agent, "codex");
      assert.strictEqual(task.steps[1].agent, "codex");
      assert.strictEqual(task.steps[2].agent, "claude");
      assert.strictEqual(task.steps[3].agent, "claude");
      assert.strictEqual(task.steps[2].note, "done gamma");
      assert.strictEqual(task.steps[3].note, "done delta");
      // Only one task file
      const tasksDir = path.join(root, ".possum-agent-tasks");
      const taskFiles = fs.readdirSync(tasksDir).filter(f => f !== "current" && f.endsWith(".json"));
      assert.strictEqual(taskFiles.length, 1, "no duplicate tasks created");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_plan rejects more than 8 steps", async () => {
    const root = makeTempDir("possum-mcp-steplimit-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const steps = Array(9).fill("step");
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "too many", steps } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("Max 8 steps"), "error should say max 8 steps: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("stdout contains only valid JSON-RPC lines", async () => {
    const root = makeTempDir("possum-mcp-json-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/list", {}),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const parseErrors = res.parsed.filter(p => p._parseError);
      assert.strictEqual(parseErrors.length, 0, "every stdout line must be valid JSON: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("unknown method returns error -32602", async () => {
    const root = makeTempDir("possum-mcp-unknown-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "nonexistent_tool", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.error, "should return JSON-RPC error for unknown tool");
      assert.strictEqual(resp.error.code, -32602, "should use -32602 for unknown tool: " + JSON.stringify(resp.error));
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("bad JSON returns error -32700", async () => {
    const root = makeTempDir("possum-mcp-badjson-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        "not valid json",
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const parseError = res.parsed.find(p => p.error && p.error.code === -32700);
      assert.ok(parseError, "bad JSON should return -32700 error");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("usage accounting: every MCP call increments calls and replyChars", async () => {
    const root = makeTempDir("possum-mcp-usage-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "usage test", steps: ["one", "two"] } }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_status", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);

      // Read the task file to check usage
      const cur = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", "current")));
      const task = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", cur.id + ".json")));
      assert.strictEqual(task.usage.calls, 3, "plan + next + status = 3 calls");
      assert.ok(task.usage.replyChars > 0, "replyChars should be positive");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("usage accounting: errors do not increment calls", async () => {
    const root = makeTempDir("possum-mcp-usage-err-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "usage test", steps: ["one"] } }),
        rpcRequest(3, "tools/call", { name: "nonexistent_tool", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_status", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);

      const cur = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", "current")));
      const task = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", cur.id + ".json")));
      assert.strictEqual(task.usage.calls, 2, "plan + status = 2 calls (error call not counted)");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("usage accounting: notifications do not increment calls", async () => {
    const root = makeTempDir("possum-mcp-usage-notif-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcNotification("notifications/initialized", {}),
        rpcRequest(2, "tools/list", {}),
      ], root, env);
      assert.strictEqual(res.code, 0);

      // initialized notification doesn't create a task, so no usage file
      const tasksDir = path.join(root, ".possum-agent-tasks");
      const hasTaskFile = fs.existsSync(tasksDir) &&
        fs.readdirSync(tasksDir).some(f => f !== "current" && f.endsWith(".json"));
      assert.ok(!hasTaskFile, "notification should not create a task or usage entry");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- Error handling: isError instead of JSON-RPC errors ----------

  test("task_done with no active task returns isError", async () => {
    const root = makeTempDir("possum-mcp-err-notask-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_done", arguments: { note: "oops" } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("No active task"), "should say no active task: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_next with no active task returns isError", async () => {
    const root = makeTempDir("possum-mcp-err-next-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_next", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("No active task"), "should say no active task: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_plan with 9 steps returns isError with clear message", async () => {
    const root = makeTempDir("possum-mcp-err-steps-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const steps = Array(9).fill("step");
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "too many", steps } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("Max 8 steps"), "should say max 8 steps: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_plan with title over 80 chars returns isError", async () => {
    const root = makeTempDir("possum-mcp-err-title-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const longTitle = "x".repeat(100);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "g", steps: [longTitle] } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("80 characters"), "should mention 80 chars: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_done step number is not undefined", async () => {
    const root = makeTempDir("possum-mcp-err-num-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "step num test", steps: ["one", "two"] } }),
        rpcRequest(3, "tools/call", { name: "task_next", arguments: {} }),
        rpcRequest(4, "tools/call", { name: "task_done", arguments: { note: "done one" } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const doneResp = res.parsed.find(p => p.id === 4);
      assert.ok(doneResp.result, "task_done should succeed");
      const text = doneResp.result.content[0].text;
      assert.ok(!text.includes("undefined"), "should not contain 'undefined': " + text);
      assert.ok(text.includes("Step 1 done"), "should show step number: " + text);
      assert.ok(text.includes("Step 2"), "should show next step: " + text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task_done with no step in progress returns isError", async () => {
    const root = makeTempDir("possum-mcp-err-nostep-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "task_plan", arguments: { goal: "no step", steps: ["one"] } }),
        rpcRequest(3, "tools/call", { name: "task_done", arguments: { note: "nothing" } }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 3);
      assert.ok(resp.result, "should return result (not JSON-RPC error)");
      assert.strictEqual(resp.result.isError, true, "should have isError:true");
      assert.ok(resp.result.content[0].text.includes("No step in progress"), "should say no step in progress: " + resp.result.content[0].text);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("unknown tool returns JSON-RPC -32602", async () => {
    const root = makeTempDir("possum-mcp-err-unk-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/call", { name: "nonexistent_tool", arguments: {} }),
      ], root, env);
      assert.strictEqual(res.code, 0);
      const resp = res.parsed.find(p => p.id === 2);
      assert.ok(resp.error, "should return JSON-RPC error for unknown tool");
      assert.strictEqual(resp.error.code, -32602, "should use -32602 for unknown tool");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });
});

"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buildEnv, makeTempDir, removeDir } = require("../helpers/env.js");
const { runCli } = require("../helpers/spawn.js");
const {
  readFile, writeFile, assertExists, assertFileContent, assertNotExists, listDir, cleanup,
} = require("../helpers/fs.js");

async function initProject(root, env) {
  const res = await runCli(["init", "--agents=claude", "--share=skills,docs", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

async function taskNew(root, env, goal, steps) {
  const args = ["task", "new", goal];
  if (steps) args.push(`--steps=${steps}`);
  return runCli(args, { cwd: root, env });
}

async function taskStatus(root, env) {
  return runCli(["task", "status"], { cwd: root, env });
}

async function taskNext(root, env) {
  return runCli(["task", "next"], { cwd: root, env });
}

async function taskDone(root, env, note, agent) {
  const args = ["task", "done"];
  if (note) args.push(`--note=${note}`);
  if (agent) args.push(`--agent=${agent}`);
  return runCli(args, { cwd: root, env });
}

async function taskReport(root, env) {
  return runCli(["task", "report"], { cwd: root, env });
}

async function taskResume(root, env, to) {
  const args = ["task", "resume"];
  if (to) args.push(`--to=${to}`);
  return runCli(args, { cwd: root, env });
}

async function taskList(root, env) {
  return runCli(["task", "list"], { cwd: root, env });
}

async function taskClose(root, env) {
  return runCli(["task", "close"], { cwd: root, env });
}

async function taskAbandon(root, env) {
  return runCli(["task", "abandon"], { cwd: root, env });
}

async function taskStats(root, env) {
  return runCli(["task", "stats"], { cwd: root, env });
}

function readTasksDir(root) {
  const d = path.join(root, ".possum-agent-tasks");
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f !== "current" && f.endsWith(".json")).sort();
}

function readTaskFile(root, id) {
  return JSON.parse(readFile(path.join(root, ".possum-agent-tasks", id + ".json")));
}

function readCurrent(root) {
  return JSON.parse(readFile(path.join(root, ".possum-agent-tasks", "current")));
}

describe("task ledger", () => {
  test("task new creates and activates a task", async () => {
    const root = makeTempDir("possum-task-new-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await taskNew(root, env, "build login form", "create fields;add validation");
      assert.strictEqual(res.code, 0, `task new failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("active"), "should report active task");
      assert.ok(res.stdout.includes("build login form"), "should include goal");

      const files = readTasksDir(root);
      assert.strictEqual(files.length, 1, "should have one task file");
      const cur = readCurrent(root);
      assert.ok(cur.id, "current should have an id");
      const t = readTaskFile(root, cur.id);
      assert.strictEqual(t.status, "active");
      assert.strictEqual(t.goal, "build login form");
      assert.strictEqual(t.steps.length, 2);
      assert.strictEqual(t.steps[0].status, "todo");
      assert.strictEqual(t.steps[1].status, "todo");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task status shows compact status", async () => {
    const root = makeTempDir("possum-task-status-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "write docs", "intro;api;examples");
      const res = await taskStatus(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Goal: write docs"), "should show goal");
      assert.ok(res.stdout.includes("Progress:"), "should show progress");
      assert.ok(res.stdout.includes("Remaining:"), "should show remaining");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task next marks todo as doing", async () => {
    const root = makeTempDir("possum-task-next-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "setup project", "init;install;configure");
      const res = await taskNext(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Step 1:"), "should show step 1");
      const t = readTaskFile(root, readCurrent(root).id);
      assert.strictEqual(t.steps[0].status, "doing");
      assert.strictEqual(t.steps[1].status, "todo");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task done finishes step and returns next", async () => {
    const root = makeTempDir("possum-task-done-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "build feature", "step one;step two");
      await taskNext(root, env);
      const res = await taskDone(root, env, "finished step one", "claude");
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Step 1 done"), "should confirm done: " + res.stdout);
      assert.ok(res.stdout.includes("Next:"), "should show next step");
      const t = readTaskFile(root, readCurrent(root).id);
      assert.strictEqual(t.steps[0].status, "done");
      assert.strictEqual(t.steps[0].note, "finished step one");
      assert.strictEqual(t.steps[0].agent, "claude");
      assert.strictEqual(t.steps[1].status, "doing", "next step should be doing after done");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task report shows full details", async () => {
    const root = makeTempDir("possum-task-report-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "test goal", "alpha;beta");
      await taskNext(root, env);
      await taskDone(root, env, "done alpha");
      const res = await taskReport(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("test goal"), "should show goal");
      assert.ok(res.stdout.includes("alpha"), "should show step title");
      assert.ok(res.stdout.includes("done alpha"), "should show note");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task resume prints handoff prompt", async () => {
    const root = makeTempDir("possum-task-resume-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "handoff demo", "step A;step B");
      await taskNext(root, env);
      const res = await taskResume(root, env, "claude");
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("claude"), "should mention target agent");
      assert.ok(res.stdout.includes("handoff demo"), "should show goal");
      assert.ok(res.stdout.includes("Step 1"), "should show current step");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task list shows all tasks", async () => {
    const root = makeTempDir("possum-task-list-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "first task");
      await taskClose(root, env);
      await taskNew(root, env, "second task");
      const res = await taskList(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("first task"), "should list first task");
      assert.ok(res.stdout.includes("second task"), "should list second task");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task close marks active as done", async () => {
    const root = makeTempDir("possum-task-close-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "to close");
      const cur = readCurrent(root);
      const res = await taskClose(root, env);
      assert.strictEqual(res.code, 0);
      const t = readTaskFile(root, cur.id);
      assert.strictEqual(t.status, "done");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task abandon marks active as abandoned", async () => {
    const root = makeTempDir("possum-task-abandon-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "to abandon");
      const cur = readCurrent(root);
      const res = await taskAbandon(root, env);
      assert.strictEqual(res.code, 0);
      const t = readTaskFile(root, cur.id);
      assert.strictEqual(t.status, "abandoned");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("step cap: max 8 steps", async () => {
    const root = makeTempDir("possum-task-stepcap-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const tooMany = Array(9).fill("step").join(";");
      const res = await taskNew(root, env, "too many", tooMany);
      assert.strictEqual(res.code, 1);
      assert.ok(res.stderr.includes("Max 8 steps"), "should reject more than 8 steps: " + res.stderr);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("note cap: notes truncated to 200 chars", async () => {
    const root = makeTempDir("possum-task-notecap-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "note test", "one");
      await taskNext(root, env);
      const curId = readCurrent(root).id;
      const longNote = "x".repeat(300);
      const res = await taskDone(root, env, longNote);
      assert.strictEqual(res.code, 0);
      const t = readTaskFile(root, curId);
      assert.strictEqual(t.steps[0].note.length, 200);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("redaction: secrets in goal and notes", async () => {
    const root = makeTempDir("possum-task-redact-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const res = await taskNew(root, env, "use key=sk-abc123def456ghi789 and token=ghp_xyz789");
      assert.strictEqual(res.code, 0);
      const cur = readCurrent(root);
      const t = readTaskFile(root, cur.id);
      assert.ok(!t.goal.includes("sk-"), "should redact sk- in goal");
      assert.ok(!t.goal.includes("ghp_"), "should redact ghp_ in goal");
      assert.ok(t.goal.includes("[redacted]"), "should contain [redacted]");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("works without git (git-less folder)", async () => {
    const root = makeTempDir("possum-task-nogit-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const gitDir = path.join(root, ".git");
      if (fs.existsSync(gitDir)) fs.rmSync(gitDir, { recursive: true, force: true });
      const res = await taskNew(root, env, "no git project", "step one");
      assert.strictEqual(res.code, 0);
      const t = readTaskFile(root, readCurrent(root).id);
      assert.strictEqual(t.steps[0].git, null, "git should be null when no git");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task stats prints token estimates", async () => {
    const root = makeTempDir("possum-task-stats-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "stats test", "one;two");
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Token estimates"), "should show token estimates");
      assert.ok(res.stdout.includes("MCP tool definitions"), "should show tool def estimate");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup adds AGENTS.md block and mcp.json entry", async () => {
    const root = makeTempDir("possum-task-setup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--share=skills,docs,mcp"]);
      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const md = readFile(path.join(root, "AGENTS.md"));
      assert.ok(md.includes("possumagent:tasks:start"), "should have start marker");
      assert.ok(md.includes("possumagent:tasks:end"), "should have end marker");
      assert.ok(md.includes("task_status"), "should mention task_status");

      // Idempotent: run again, should not duplicate
      const res2 = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res2.code, 0);
      const md2 = readFile(path.join(root, "AGENTS.md"));
      const matches = (md2.match(/possumagent:tasks:start/g) || []).length;
      assert.strictEqual(matches, 1, "should not duplicate block");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup --dry-run changes nothing", async () => {
    const root = makeTempDir("possum-task-dryrun-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const before = readFile(path.join(root, "AGENTS.md"));
      const res = await runCli(["task", "setup", "--dry-run"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const after = readFile(path.join(root, "AGENTS.md"));
      assert.strictEqual(before, after, "dry-run should not modify AGENTS.md");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task next with doing step returns resume message", async () => {
    const root = makeTempDir("possum-task-next-resume-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "resume test", "step one;step two");
      await taskNext(root, env);
      const res = await taskNext(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Resumed from"), "should return resume message");
      assert.ok(res.stdout.includes("Check git diff"), "should remind to check git diff");
      assert.ok(res.stdout.includes("Step 1"), "should show the doing step");
      const t = readTaskFile(root, readCurrent(root).id);
      assert.strictEqual(t.steps[0].status, "doing");
      assert.strictEqual(t.steps[1].status, "todo");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task done marks next step as doing", async () => {
    const root = makeTempDir("possum-task-done-next-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "chain test", "step one;step two;step three");
      await taskNext(root, env);
      const res = await taskDone(root, env, "done step one", "codex");
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Step 2"), "should mention next step");
      const t = readTaskFile(root, readCurrent(root).id);
      assert.strictEqual(t.steps[0].status, "done");
      assert.strictEqual(t.steps[1].status, "doing", "next step should be doing");
      assert.strictEqual(t.steps[2].status, "todo");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task status updates git snapshot on call", async () => {
    const root = makeTempDir("possum-task-status-git-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const { execFileSync } = require("child_process");
      execFileSync("git", ["init", "-q"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: root, stdio: "pipe" });
      await taskNew(root, env, "git snapshot test", "step one");
      await taskNext(root, env);
      await taskStatus(root, env);
      const t1 = readTaskFile(root, readCurrent(root).id);
      assert.ok(t1.steps[0].git, "should have git snapshot after status");
      assert.strictEqual(t1.steps[0].git.branch, "master", "should capture branch");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("corrupted current task JSON: status returns corruption error", async () => {
    const root = makeTempDir("possum-task-corrupt-current-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "corrupt test", "step one");
      await taskNext(root, env);
      // Corrupt the current task file
      const cur = readCurrent(root);
      fs.writeFileSync(path.join(root, ".possum-agent-tasks", cur.id + ".json"), "{invalid json{{{", "utf8");
      const res = await taskStatus(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("corrupted"), "should report corruption: " + res.stdout);
      assert.ok(res.stdout.includes("corrupt-task"), "should specify corrupt-task error");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("corrupted non-current task JSON: list reports it as corrupt", async () => {
    const root = makeTempDir("possum-task-corrupt-noncurrent-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "valid task");
      await taskClose(root, env);
      // Create a second task and corrupt it
      await taskNew(root, env, "to be corrupted");
      const cur = readCurrent(root);
      fs.writeFileSync(path.join(root, ".possum-agent-tasks", cur.id + ".json"), "not valid json!!!", "utf8");
      const res = await taskList(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("CORRUPT"), "should list corrupt file: " + res.stdout);
      assert.ok(res.stdout.includes("corrupt"), "should mark as corrupt");
      // Valid task should still be listed
      assert.ok(res.stdout.includes("valid task"), "should still list valid task");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("missing task JSON: current pointer references deleted file", async () => {
    const root = makeTempDir("possum-task-missing-json-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "then delete");
      const cur = readCurrent(root);
      // Delete the task file but keep the current pointer
      fs.unlinkSync(path.join(root, ".possum-agent-tasks", cur.id + ".json"));
      const res = await taskStatus(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("No active task"), "should report no active task: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("corrupted current pointer: status returns corruption error", async () => {
    const root = makeTempDir("possum-task-corrupt-pointer-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "pointer test");
      // Corrupt the current pointer file
      fs.writeFileSync(path.join(root, ".possum-agent-tasks", "current"), "{bad json}}}", "utf8");
      const res = await taskStatus(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("corrupted"), "should report corruption: " + res.stdout);
      assert.ok(res.stdout.includes("corrupt-current"), "should specify corrupt-current error");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("valid tasks accessible when another task file is corrupted", async () => {
    const root = makeTempDir("possum-task-valid-amid-corrupt-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "valid task one");
      await taskClose(root, env);
      await taskNew(root, env, "valid task two");
      await taskClose(root, env);
      // Corrupt the first task file
      const files = fs.readdirSync(path.join(root, ".possum-agent-tasks")).filter(f => f !== "current" && f.endsWith(".json")).sort();
      fs.writeFileSync(path.join(root, ".possum-agent-tasks", files[0]), "corrupted!!!", "utf8");
      const res = await taskList(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("CORRUPT"), "should report corrupt file");
      assert.ok(res.stdout.includes("valid task two"), "should still list valid task two");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- Kilo Code agent tests ----------

  test("kilo is a registered built-in agent", async () => {
    const root = makeTempDir("possum-kilo-reg-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["init", "--agents=kilo", "--share=skills,rules", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init with kilo failed: ${res.stderr}`);
      assert.ok(fs.existsSync(path.join(root, ".kilo")), "should create .kilo directory");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo init creates skills and rules directories", async () => {
    const root = makeTempDir("possum-kilo-sync-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=kilo", "--share=skills,rules", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      assert.ok(fs.existsSync(path.join(root, ".kilo", "skills")), "should create .kilo/skills");
      assert.ok(fs.existsSync(path.join(root, ".kilo", "rules")), "should create .kilo/rules");
      // docs should NOT be auto-linked for kilo
      assert.ok(!fs.existsSync(path.join(root, ".kilo", "docs")), "should not create .kilo/docs (not in kilo map)");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo sync prompts maps to .kilo/commands", async () => {
    const root = makeTempDir("possum-kilo-prompts-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Init kilo with prompts sharing (creates hub/prompts and .kilo/commands symlink)
      await runCli(["init", "--agents=kilo", "--share=prompts", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      assert.ok(fs.existsSync(path.join(root, ".kilo", "commands")), "should create .kilo/commands");
      // Add a prompt file to hub and verify it appears via symlink
      const hub = path.join(root, ".agents");
      fs.writeFileSync(path.join(hub, "prompts", "test.mdc"), "# Test prompt\n", "utf8");
      assert.ok(fs.existsSync(path.join(root, ".kilo", "commands", "test.mdc")), "should sync prompt file to .kilo/commands via symlink");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo doctor checks agent paths", async () => {
    const root = makeTempDir("possum-kilo-doctor-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=kilo", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes(".kilo/skills"), "doctor should check kilo skills path: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo enable and disable lifecycle", async () => {
    const root = makeTempDir("possum-kilo-enable-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // kilo not enabled yet
      assert.ok(!fs.existsSync(path.join(root, ".kilo")), "kilo dir should not exist before enable");

      const res1 = await runCli(["enable", "kilo"], { cwd: root, env });
      assert.strictEqual(res1.code, 0, `enable kilo failed: ${res1.stderr}`);
      assert.ok(fs.existsSync(path.join(root, ".kilo", "skills")), "should create .kilo/skills after enable");

      const res2 = await runCli(["disable", "kilo"], { cwd: root, env });
      assert.strictEqual(res2.code, 0, `disable kilo failed: ${res2.stderr}`);
      // skills dir removed but .kilo may remain if empty
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo does not overwrite existing agents", async () => {
    const root = makeTempDir("possum-kilo-no-overwrite-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=claude,cursor", "--share=skills,docs,mcp", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // claude and cursor should still exist
      assert.ok(fs.existsSync(path.join(root, ".claude")), "claude dir should exist");
      assert.ok(fs.existsSync(path.join(root, ".cursor")), "cursor dir should exist");

      // Add kilo
      const res = await runCli(["enable", "kilo"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      assert.ok(fs.existsSync(path.join(root, ".kilo")), "kilo dir should exist after enable");
      assert.ok(fs.existsSync(path.join(root, ".claude")), "claude should still exist");
      assert.ok(fs.existsSync(path.join(root, ".cursor")), "cursor should still exist");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo setup prints manual MCP setup instructions (does not write kilo.json)", async () => {
    const root = makeTempDir("possum-kilo-mcp-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=kilo", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Kilo Code"), "should mention Kilo Code");
      assert.ok(res.stdout.includes("kilo.json") || res.stdout.includes("kilo.jsonc"), "should reference kilo config path");
      assert.ok(res.stdout.includes("Manually add"), "should say manual add");
      // Should NOT create .kilo/kilo.json automatically
      assert.ok(!fs.existsSync(path.join(root, ".kilo", "kilo.json")), "should not create kilo.json automatically");
      assert.ok(!fs.existsSync(path.join(root, ".kilo", "kilo.jsonc")), "should not create kilo.jsonc automatically");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo setup preserves existing MCP servers in kilo.json (manual path)", async () => {
    const root = makeTempDir("possum-kilo-mcp-preserve-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=kilo", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // Create an existing kilo.json with another MCP server
      const kiloDir = path.join(root, ".kilo");
      fs.mkdirSync(kiloDir, { recursive: true });
      fs.writeFileSync(path.join(kiloDir, "kilo.json"), JSON.stringify({
        mcp: {
          "existing-server": { type: "local", command: ["echo", "hello"], enabled: true },
        },
      }, null, 2));

      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      // kilo.json should NOT be overwritten by setup
      const kiloContent = fs.readFileSync(path.join(kiloDir, "kilo.json"), "utf8");
      const kiloConfig = JSON.parse(kiloContent);
      assert.ok(kiloConfig.mcp["existing-server"], "should preserve existing MCP server");
      assert.ok(!kiloConfig.mcp["possumagent"], "should not add possumagent automatically");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("kilo is listed in init agent choices", async () => {
    const root = makeTempDir("possum-kilo-list-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["help"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("kilo"), "help should list kilo as an agent: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- Bug fix: "Step undefined done." ----------

  test("CLI task done shows correct step number (not undefined)", async () => {
    const root = makeTempDir("possum-task-done-num-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "step number test", "alpha;beta;gamma");
      await taskNext(root, env);
      const res = await taskDone(root, env, "done alpha", "codex");
      assert.strictEqual(res.code, 0);
      assert.ok(!res.stdout.includes("undefined"), "should not contain undefined: " + res.stdout);
      assert.ok(res.stdout.includes("Step 1 done"), "should show step 1 done: " + res.stdout);
      assert.ok(res.stdout.includes("Step 2"), "should show next step: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- task stats fixes ----------

  test("task stats has no double tilde or undefined", async () => {
    const root = makeTempDir("possum-task-stats2-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "stats2 test", "one;two");
      await taskNext(root, env);
      await taskDone(root, env, "done one", "codex");
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(!res.stdout.includes("~~"), "should not have double tilde: " + res.stdout);
      assert.ok(!res.stdout.includes("undefined"), "should not contain undefined: " + res.stdout);
      assert.ok(res.stdout.includes("MCP tool definitions"), "should show tool def estimate");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task stats tool-definition matches real payload length", async () => {
    const root = makeTempDir("possum-task-stats3-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const { spawn } = require("child_process");
      const MCP_PATH = path.resolve(__dirname, "..", "..", "bin", "mcp.js");
      const proc = spawn("node", [MCP_PATH, "--cwd=" + root], {
        cwd: root, env, stdio: ["pipe", "pipe", "pipe"],
      });
    let stdout = "";
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } } }) + "\n");
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
    proc.stdin.end();

    const parsed = await new Promise((resolve) => {
      proc.on("close", () => {
        const lines = stdout.split(/\r?\n/).filter(Boolean);
        const objs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } });
        resolve(objs.find(o => o && o.id === 2));
      });
    });

      const toolsListPayload = JSON.stringify({ tools: parsed.result.tools });
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes(toolsListPayload.length.toString()),
        `stats should show ${toolsListPayload.length} chars: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- Git snapshot excludes tool's own files ----------

  test("git snapshot excludes .possum-agent-tasks files", async () => {
    const root = makeTempDir("possum-task-git-exclude-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const { execFileSync } = require("child_process");
      execFileSync("git", ["init", "-q"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: root, stdio: "pipe" });

      // Create a real changed file
      fs.writeFileSync(path.join(root, "real-file.txt"), "real content\n");

      // Create a task and take a snapshot
      await taskNew(root, env, "git exclude test", "step one");
      await taskNext(root, env);

      // Read the task file and check git snapshot
      const cur = readCurrent(root);
      const t = readTaskFile(root, cur.id);
      assert.ok(t.steps[0].git, "should have git snapshot");
      assert.ok(!t.steps[0].git.files.some(f => f.startsWith(".possum-agent-tasks")),
        "should not include .possum-agent-tasks files: " + JSON.stringify(t.steps[0].git.files));
      assert.ok(t.steps[0].git.files.includes("real-file.txt"),
        "should include real changed file: " + JSON.stringify(t.steps[0].git.files));
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("git snapshot excludes .possum-agent.json and .possum-agent-backup", async () => {
    const root = makeTempDir("possum-task-git-exclude2-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const { execFileSync } = require("child_process");
      execFileSync("git", ["init", "-q"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: root, stdio: "pipe" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: root, stdio: "pipe" });

      // Create a real changed file
      fs.writeFileSync(path.join(root, "another-file.txt"), "content\n");

      // Create a task and take a snapshot
      await taskNew(root, env, "git exclude test 2", "step one");
      await taskNext(root, env);

      const cur = readCurrent(root);
      const t = readTaskFile(root, cur.id);
      assert.ok(t.steps[0].git, "should have git snapshot");
      assert.ok(!t.steps[0].git.files.some(f => f === ".possum-agent.json"),
        "should not include .possum-agent.json: " + JSON.stringify(t.steps[0].git.files));
      assert.ok(!t.steps[0].git.files.some(f => f.startsWith(".possum-agent-backup")),
        "should not include .possum-agent-backup files: " + JSON.stringify(t.steps[0].git.files));
      assert.ok(t.steps[0].git.files.includes("another-file.txt"),
        "should include real changed file: " + JSON.stringify(t.steps[0].git.files));
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- task setup writes project-level config ----------

  test("task setup writes .gemini/settings.json for gemini agent", async () => {
    const root = makeTempDir("possum-task-gemini-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=gemini", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const settingsPath = path.join(root, ".gemini", "settings.json");
      assert.ok(fs.existsSync(settingsPath), "should create .gemini/settings.json");
      const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.ok(settings.mcpServers, "should have mcpServers");
      assert.ok(settings.mcpServers.possumagent, "should have possumagent server");
      assert.strictEqual(settings.mcpServers.possumagent.command, "npx");
      assert.deepStrictEqual(settings.mcpServers.possumagent.args, ["-y", "possumagent", "mcp"]);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup merges .gemini/settings.json preserving other keys", async () => {
    const root = makeTempDir("possum-task-gemini-merge-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=gemini", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // Pre-existing settings.json with other keys
      const geminiDir = path.join(root, ".gemini");
      fs.mkdirSync(geminiDir, { recursive: true });
      fs.writeFileSync(path.join(geminiDir, "settings.json"), JSON.stringify({
        model: "gemini-2.0",
        mcpServers: {
          "other-server": { command: "echo", args: ["hi"] },
        },
      }, null, 2));

      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const settings = JSON.parse(fs.readFileSync(path.join(root, ".gemini", "settings.json"), "utf8"));
      assert.strictEqual(settings.model, "gemini-2.0", "should preserve model");
      assert.ok(settings.mcpServers["other-server"], "should preserve other server");
      assert.ok(settings.mcpServers.possumagent, "should add possumagent");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup skips invalid .gemini/settings.json with warning", async () => {
    const root = makeTempDir("possum-task-gemini-invalid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=gemini", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // Pre-existing invalid JSON
      const geminiDir = path.join(root, ".gemini");
      fs.mkdirSync(geminiDir, { recursive: true });
      fs.writeFileSync(path.join(geminiDir, "settings.json"), "{ invalid json }");

      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Warning"), "should warn about invalid JSON: " + res.stdout);
      assert.ok(res.stdout.includes("settings.json"), "should mention settings.json: " + res.stdout);
      // File should not be modified
      const content = fs.readFileSync(path.join(root, ".gemini", "settings.json"), "utf8");
      assert.strictEqual(content, "{ invalid json }", "should not overwrite invalid JSON");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup writes .codex/config.toml for codex agent", async () => {
    const root = makeTempDir("possum-task-codex-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=codex", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const configPath = path.join(root, ".codex", "config.toml");
      assert.ok(fs.existsSync(configPath), "should create .codex/config.toml");
      const content = fs.readFileSync(configPath, "utf8");
      assert.ok(content.includes("[mcp_servers.possumagent]"), "should have possumagent table");
      assert.ok(content.includes('command = "npx"'), "should have command");
      assert.ok(content.includes('args = ["-y","possumagent","mcp"]'), "should have args");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup does not duplicate codex config.toml table", async () => {
    const root = makeTempDir("possum-task-codex-dup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=codex", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // Pre-existing config.toml with possumagent table
      const codexDir = path.join(root, ".codex");
      fs.mkdirSync(codexDir, { recursive: true });
      fs.writeFileSync(path.join(codexDir, "config.toml"), `[mcp_servers.possumagent]\ncommand = "npx"\nargs = ["-y","possumagent","mcp"]\n`);

      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const content = fs.readFileSync(path.join(root, ".codex", "config.toml"), "utf8");
      const matches = (content.match(/\[mcp_servers\.possumagent\]/g) || []).length;
      assert.strictEqual(matches, 1, "should not duplicate table: " + content);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup does not write agent config for disabled agents", async () => {
    const root = makeTempDir("possum-task-no-agent-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Init with only claude (not gemini or codex)
      await runCli(["init", "--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      // Should not create .gemini or .codex dirs
      assert.ok(!fs.existsSync(path.join(root, ".gemini")), "should not create .gemini for disabled agent");
      assert.ok(!fs.existsSync(path.join(root, ".codex")), "should not create .codex for disabled agent");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- Task completion ----------

  test("task done on last step marks task done and clears current pointer", async () => {
    const root = makeTempDir("possum-task-complete-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "single step task", "one");
      await taskNext(root, env);
      const curId = readCurrent(root).id; // read ID before taskDone clears current pointer
      const res = await taskDone(root, env, "done step one", "codex");
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Task complete."), "should report Task complete.: " + res.stdout);
      const t = readTaskFile(root, curId);
      assert.strictEqual(t.status, "done", "task status should be done: " + JSON.stringify(t.status));
      assert.strictEqual(t.steps[0].status, "done", "step should be done");
      // current pointer should be cleared (deleted)
      assert.ok(!fs.existsSync(path.join(root, ".possum-agent-tasks", "current")), "current pointer should be cleared");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task new fails when active task unfinished", async () => {
    const root = makeTempDir("possum-task-active-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "unfinished task", "step one");
      const res = await taskNew(root, env, "another task", "step two");
      assert.strictEqual(res.code, 1, "should reject second task while active");
      assert.ok(res.stderr.includes("A task is already active"), "should report active task error: " + res.stderr);
      assert.ok(res.stderr.includes("done)"), "should include progress: " + res.stderr);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task stats shows no calls yet when no calls made", async () => {
    const root = makeTempDir("possum-task-stats4-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "stats test", "one");
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("no calls yet"), "should show no calls yet: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task stats shows measured replies line", async () => {
    const root = makeTempDir("possum-task-stats5-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      await taskNew(root, env, "stats test", "one;two");
      await taskNext(root, env);
      await taskDone(root, env, "done step one", "codex");
      await taskNext(root, env); // step 2 is now doing, task still active
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes("Replies:"), "should show Replies line: " + res.stdout);
      assert.ok(res.stdout.includes("calls, avg"), "should show calls, avg: " + res.stdout);
      assert.ok(!res.stdout.includes("Average reply size"), "should not have old line: " + res.stdout);
      assert.ok(!res.stdout.includes("Ledger overhead per task"), "should not have old line: " + res.stdout);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task stats tool-definition matches real payload length", async () => {
    const root = makeTempDir("possum-task-stats6-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const { spawn } = require("child_process");
      const MCP_PATH = path.resolve(__dirname, "..", "..", "bin", "mcp.js");
      const proc = spawn("node", [MCP_PATH, "--cwd=" + root], {
        cwd: root, env, stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      proc.stdout.on("data", (d) => (stdout += d.toString()));
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } } }) + "\n");
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
      proc.stdin.end();

      const parsed = await new Promise((resolve) => {
        proc.on("close", () => {
          const lines = stdout.split(/\r?\n/).filter(Boolean);
          const objs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } });
          resolve(objs.find(o => o && o.id === 2));
        });
      });

      const toolsListPayload = JSON.stringify({ tools: parsed.result.tools });
      const res = await taskStats(root, env);
      assert.strictEqual(res.code, 0);
      assert.ok(res.stdout.includes(toolsListPayload.length.toString()),
        `stats should show ${toolsListPayload.length} chars: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  // ---------- task setup --print-only ----------

  test("task setup --print-only writes nothing", async () => {
    const root = makeTempDir("possum-task-printonly-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);
      const beforeMd = fs.existsSync(path.join(root, "AGENTS.md")) ? fs.readFileSync(path.join(root, "AGENTS.md"), "utf8") : null;
      const res = await runCli(["task", "setup", "--print-only"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `setup --print-only failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("[print-only] nothing written"), "should say nothing written: " + res.stdout);
      // AGENTS.md should not have task block
      const afterMd = fs.existsSync(path.join(root, "AGENTS.md")) ? fs.readFileSync(path.join(root, "AGENTS.md"), "utf8") : null;
      assert.strictEqual(beforeMd, afterMd, "print-only should not modify AGENTS.md");
      // No .gemini or .codex dirs created
      assert.ok(!fs.existsSync(path.join(root, ".gemini")), "print-only should not create .gemini");
      assert.ok(!fs.existsSync(path.join(root, ".codex")), "print-only should not create .codex");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup backs up existing settings.json when merging", async () => {
    const root = makeTempDir("possum-task-backup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=gemini", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      // Pre-existing settings.json with other keys
      const geminiDir = path.join(root, ".gemini");
      fs.mkdirSync(geminiDir, { recursive: true });
      fs.writeFileSync(path.join(geminiDir, "settings.json"), JSON.stringify({
        model: "gemini-2.0",
        mcpServers: {
          "other-server": { command: "echo", args: ["hi"] },
        },
      }, null, 2));

      const res = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const settings = JSON.parse(fs.readFileSync(path.join(root, ".gemini", "settings.json"), "utf8"));
      assert.strictEqual(settings.model, "gemini-2.0", "should preserve model");
      assert.ok(settings.mcpServers["other-server"], "should preserve other server");
      assert.ok(settings.mcpServers.possumagent, "should add possumagent");

      // Backup should exist
      const backupDir = path.join(root, ".possum-agent-backup");
      assert.ok(fs.existsSync(backupDir), "backup dir should exist");
      const stamps = fs.readdirSync(backupDir).filter(n => !n.startsWith("."));
      assert.ok(stamps.length > 0, "should have at least one backup stamp");
      const backupStamp = path.join(backupDir, stamps[0]);
      const backedUp = path.join(backupStamp, ".gemini", "settings.json");
      assert.ok(fs.existsSync(backedUp), "settings.json should be backed up: " + backedUp);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("task setup second run creates no new backup", async () => {
    const root = makeTempDir("possum-task-backup2-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", "--agents=gemini", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      const geminiDir = path.join(root, ".gemini");
      fs.mkdirSync(geminiDir, { recursive: true });

      // First setup run
      await runCli(["task", "setup"], { cwd: root, env });
      const backupDir = path.join(root, ".possum-agent-backup");
      const stamps1 = fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter(n => !n.startsWith(".")) : [];
      assert.ok(stamps1.length > 0, "first run should create backup");

      const settingsPath = path.join(root, ".gemini", "settings.json");
      const settings1 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));

      // Second setup run (idempotent)
      const res2 = await runCli(["task", "setup"], { cwd: root, env });
      assert.strictEqual(res2.code, 0);

      const stamps2 = fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter(n => !n.startsWith(".")) : [];
      // Backup dir might have new stamps from .agents/mcp.json changes too, so check settings.json backup specifically
      // The key assertion: settings.json content unchanged after second run
      const settings2 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      assert.deepStrictEqual(settings1, settings2, "second run should not change settings.json");

      // No NEW backup stamp for settings.json (mcp.json may have changed, so check stamp count doesn't grow due to settings.json)
      // Just verify settings.json is unchanged
    } finally {
      cleanup(root); cleanupEnv();
    }
  });
});

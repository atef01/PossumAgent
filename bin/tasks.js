"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const TASKS_DIR = ".possum-agent-tasks";
const CURRENT_FILE = "current";
const MAX_STEPS = 8;
const MAX_TITLE = 80;
const MAX_NOTE = 200;

// ---------- shared MCP tool definitions (single source of truth) ----------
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

function toolsListPayload() {
  return JSON.stringify({ tools });
}

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/g,
  /ghp_[A-Za-z0-9]{36,}/g,
  /AKIA[A-Z0-9]{16}/g,
  /xox[a-zA-Z0-9-]{10,}/g,
  /\b(key|token|secret|password)\s*[:=]\s*['"]?[^\s'"]+/gi,
];

function redact(s) {
  if (typeof s !== "string") return s;
  let out = s;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, "[redacted]");
  }
  return out;
}

function writeJsonAtomic(file, data) {
  const tmp = file + ".tmp." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function readJsonResult(file) {
  let content;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch {
    return { ok: false, error: "missing" };
  }
  try {
    return { ok: true, data: JSON.parse(content) };
  } catch {
    return { ok: false, error: "corrupt" };
  }
}

function gitSnapshot(cwd) {
  try {
    const branch = cp.execFileSync("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd, stdio: ["pipe", "pipe", "pipe"],
    }).toString().trim();
    let files = [];
    try {
      const porcelain = cp.execFileSync("git", ["status", "--porcelain"], {
        cwd, stdio: ["pipe", "pipe", "pipe"],
      }).toString();
      files = porcelain.split(/\r?\n/)
        .filter(Boolean)
        .map(l => l.slice(3))
        .filter(f => !f.startsWith(TASKS_DIR + "/") && f !== ".possum-agent.json" && !f.startsWith(".possum-agent-backup/"))
        .slice(0, 8);
    } catch { files = []; }
    return { branch, files };
  } catch {
    return null;
  }
}

function tasksDir(root) { return path.join(root, TASKS_DIR); }
function currentPath(root) { return path.join(tasksDir(root), CURRENT_FILE); }
function taskPath(root, id) { return path.join(tasksDir(root), id + ".json"); }

function incrementUsage(root, task, replyChars) {
  if (!task) return;
  task.usage.calls += 1;
  if (replyChars) task.usage.replyChars += replyChars;
  writeJsonAtomic(taskPath(root, task.id), task);
}

function ensureDir(root) {
  const d = tasksDir(root);
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function getCurrent(root) {
  const d = tasksDir(root);
  if (!fs.existsSync(d)) return { ok: false, error: "no-tasks-dir", task: null };

  const curResult = readJsonResult(currentPath(root));
  if (!curResult.ok) {
    return { ok: false, error: curResult.error === "corrupt" ? "corrupt-current" : "missing-current", task: null };
  }
  if (!curResult.data || !curResult.data.id) {
    return { ok: false, error: "missing-current", task: null };
  }

  const taskResult = readJsonResult(taskPath(root, curResult.data.id));
  if (!taskResult.ok) {
    return { ok: false, error: taskResult.error === "corrupt" ? "corrupt-task" : "missing-task", task: null };
  }

  return { ok: true, task: taskResult.data };
}

function newTask(root, goal, stepsArg, dryRun) {
  ensureDir(root);
  const cur = getCurrent(root);
  if (cur.ok && cur.task && cur.task.status === "active") {
    throw new Error("an active task already exists. Close it first: possum-agent task close");
  }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const steps = stepsArg ? stepsArg.split(";").map(s => s.trim()).filter(Boolean) : [];
  if (steps.length > MAX_STEPS) throw new Error("Max 8 steps. Group related steps and call task_plan again.");
  for (const t of steps) if (t.length > MAX_TITLE) throw new Error("Step titles must be 80 characters or less.");

  const now = new Date().toISOString();
  const task = {
    id, goal: redact(goal), status: "active", createdAt: now, updatedAt: now,
    steps: steps.map((t, i) => ({ n: i + 1, title: redact(t), status: "todo", agent: null, startedAt: null, doneAt: null, note: null, git: null })),
    usage: { calls: 0, replyChars: 0 },
  };
  if (!dryRun) {
    writeJsonAtomic(taskPath(root, id), task);
    writeJsonAtomic(currentPath(root), { id });
  }
  return task;
}

function nextStep(root, agent, dryRun) {
  const cur = getCurrent(root);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
    }
    throw new Error("no active task");
  }
  const task = cur.task;
  if (task.status !== "active") throw new Error("No active task. Call task_plan first.");
  const step = task.steps.find(s => s.status === "todo");
  if (!step) {
    const allDone = task.steps.every(s => s.status === "done");
    if (allDone) throw new Error("no todo steps left; task is complete");
    throw new Error("no todo steps left");
  }
  step.status = "doing";
  step.agent = agent || getAgent(root) || null;
  step.startedAt = new Date().toISOString();
  step.git = gitSnapshot(root);
  task.updatedAt = new Date().toISOString();
  if (!dryRun) writeJsonAtomic(taskPath(root, task.id), task);
  return step;
}

function doneStep(root, note, agent, dryRun) {
  const cur = getCurrent(root);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
    }
    throw new Error("no active task");
  }
  const task = cur.task;
  if (task.status !== "active") throw new Error("No active task. Call task_plan first.");
  const curStep = task.steps.find(s => s.status === "doing");
  if (!curStep) throw new Error("No step in progress. Call task_next first.");
  if (note) curStep.note = redact(note).slice(0, MAX_NOTE);
  curStep.status = "done";
  curStep.agent = agent || curStep.agent || getAgent(root);
  curStep.doneAt = new Date().toISOString();
  curStep.git = gitSnapshot(root);
  task.updatedAt = new Date().toISOString();
  const next = task.steps.find(s => s.status === "todo");
  if (next && !dryRun) {
    next.status = "doing";
    next.agent = agent || getAgent(root) || null;
    next.startedAt = new Date().toISOString();
    next.git = gitSnapshot(root);
  }
  if (!dryRun) writeJsonAtomic(taskPath(root, task.id), task);
  return next;
}

function taskStatus(root) {
  const cur = getCurrent(root);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      return `Error: task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`;
    }
    return "No active task.";
  }
  const task = cur.task;
  const doing = task.steps.find(s => s.status === "doing");
  if (doing) doing.git = gitSnapshot(root);
  const todo = task.steps.filter(s => s.status === "todo").map(s => s.title);
  const doneCount = task.steps.filter(s => s.status === "done").length;
  const lastNotes = task.steps.filter(s => s.note).map(s => s.note).slice(-2);
  const changed = doing ? (doing.git && doing.git.files ? doing.git.files : []) : [];
  task.updatedAt = new Date().toISOString();
  writeJsonAtomic(taskPath(root, task.id), task);
  let out = `Goal: ${task.goal}\n`;
  out += `Progress: ${doneCount}/${task.steps.length} steps done\n`;
  if (doing) out += `Current: Step ${doing.n}: ${doing.title} (doing by ${doing.agent || "?"})\n`;
  if (lastNotes.length) out += `Last notes: ${lastNotes.join("; ")}\n`;
  if (todo.length) out += `Remaining: ${todo.slice(0, 5).join(", ")}\n`;
  if (changed.length) out += `Changed files: ${changed.join(", ")}\n`;
  return out.trim();
}

function taskReport(root, full) {
  const cur = getCurrent(root);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      return `Error: task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`;
    }
    return "No active task.";
  }
  const task = cur.task;
  let out = `Task ${task.id}\n`;
  out += `Goal: ${task.goal}\n`;
  out += `Status: ${task.status} | ${task.steps.filter(s => s.status === "done").length}/${task.steps.length} steps\n`;
  out += `Created: ${task.createdAt} | Updated: ${task.updatedAt}\n`;
  out += `Usage: ${task.usage.calls} calls, ~${Math.ceil(task.usage.replyChars / 4)} est. tokens in replies\n\n`;
  for (const s of task.steps) {
    out += `Step ${s.n}: ${s.title}\n`;
    out += `  status: ${s.status} | agent: ${s.agent || "-"}\n`;
    if (s.startedAt) out += `  started: ${s.startedAt}\n`;
    if (s.doneAt) out += `  done: ${s.doneAt}\n`;
    if (s.note) out += `  note: ${s.note}\n`;
    if (s.git) {
      out += `  git: ${s.git.branch} | files: ${s.git.files.length ? s.git.files.join(", ") : "(none)"}\n`;
    }
    out += "\n";
  }
  if (full) {
    out += `Usage detail: ${JSON.stringify(task.usage)}\n`;
  }
  return out.trim();
}

function taskResume(root, to) {
  const cur = getCurrent(root);
  if (!cur.ok) {
    if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
      return `Error: task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`;
    }
    return "No active task to resume.";
  }
  const task = cur.task;
  const done = task.steps.filter(s => s.status === "done").map(s => `Step ${s.n}: ${s.title}`);
  const doing = task.steps.find(s => s.status === "doing");
  const todo = task.steps.filter(s => s.status === "todo").map(s => `Step ${s.n}: ${s.title}`);
  let out = `Continue this task in ${to || "the next agent"}.\n`;
  out += `Goal: ${task.goal}\n`;
  if (done.length) {
    out += `Finished steps:\n`;
    for (const d of done) out += `  ${d}\n`;
  }
  if (doing) {
    out += `Current step: Step ${doing.n}: ${doing.title} (started by ${doing.agent || "?"}). Check the git diff before continuing.\n`;
  }
  if (todo.length) {
    out += `Remaining steps:\n`;
    for (const t of todo.slice(0, 5)) out += `  ${t}\n`;
  }
  out += `Run: possumagent task status (or MCP task_status) to see the full state.\n`;
  return out.trim();
}

function taskList(root) {
  const d = tasksDir(root);
  if (!fs.existsSync(d)) return "No tasks yet.";
  const files = fs.readdirSync(d).filter(f => f !== CURRENT_FILE && f.endsWith(".json")).sort();
  if (!files.length) return "No tasks yet.";
  let out = "Tasks:\n";
  const curResult = readJsonResult(currentPath(root));
  const curId = curResult.ok && curResult.data && curResult.data.id ? curResult.data.id : null;
  for (const f of files) {
    const result = readJsonResult(path.join(d, f));
    if (!result.ok) {
      out += `  ${f}: [CORRUPT - ${result.error}]\n`;
      continue;
    }
    const t = result.data;
    const marker = t.id === curId ? " *" : "";
    out += `  ${t.id}: ${t.goal} [${t.status}]${marker}\n`;
  }
  return out.trim();
}

function taskClose(root, dryRun) {
  const cur = getCurrent(root);
  if (!cur.ok) throw new Error("no active task to close");
  const task = cur.task;
  if (task.status !== "active") throw new Error("no active task to close");
  task.status = "done";
  task.updatedAt = new Date().toISOString();
  if (!dryRun) {
    writeJsonAtomic(taskPath(root, task.id), task);
    try { fs.unlinkSync(currentPath(root)); } catch { }
  }
  return task;
}

function taskAbandon(root, dryRun) {
  const cur = getCurrent(root);
  if (!cur.ok) throw new Error("no active task to abandon");
  const task = cur.task;
  if (task.status !== "active") throw new Error("no active task to abandon");
  task.status = "abandoned";
  task.updatedAt = new Date().toISOString();
  if (!dryRun) {
    writeJsonAtomic(taskPath(root, task.id), task);
    try { fs.unlinkSync(currentPath(root)); } catch { }
  }
  return task;
}

function taskStats(root) {
  const cur = getCurrent(root);
  const task = cur.ok ? cur.task : null;
  const tok = (n) => Math.ceil(n / 4);
  const fmt = (n) => "~" + n.toLocaleString("en-US");
  let out = "Token estimates (chars / 4):\n";
  out += `  Active task ledger: ${task ? fmt(JSON.stringify(task).length) : "0"} tokens\n`;
  if (task) {
    const avgReply = task.usage.calls > 0
      ? `${task.usage.replyChars} chars (${fmt(tok(task.usage.replyChars / task.usage.calls))} tokens per reply)`
      : "no calls yet";
    out += `  Usage calls: ${task.usage.calls}, reply chars: ${task.usage.replyChars} (${avgReply})\n`;
  }
  // MCP tool definitions payload (shared with MCP server)
  out += `  MCP tool definitions: ${fmt(tok(toolsListPayload().length))} tokens (${toolsListPayload().length} chars)\n`;
  // AGENTS.md block estimate
  const agentsBlock = `<!-- possumagent:tasks:start -->\nIf a task is active, call task_status first and continue from the current step. For long tasks call task_plan (max 8 steps). After each step call task_done with a note of at most 30 words. If there is no MCP, run: possumagent task done --note "...".<!-- possumagent:tasks:end -->\n`;
  out += `  AGENTS.md task block: ${fmt(tok(agentsBlock.length))} tokens\n`;
  out += `  Average reply size: small plain text (<100 chars typical)\n`;
  out += `  Ledger overhead per task: ${fmt(tok(500))} tokens (one JSON file + current pointer)\n`;
  return out.trim();
}

function taskSetup(root, dryRun) {
  const cwd = root;
  const agentsMd = path.join(cwd, "AGENTS.md");
  const start = "<!-- possumagent:tasks:start -->";
  const end = "<!-- possumagent:tasks:end -->";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = `${start}\nIf a task is active, call task_status first and continue from the current step. For long tasks call task_plan (max 8 steps). After each step call task_done with a note of at most 30 words. If there is no MCP, run: possumagent task done --note "...".${end}\n`;

  let changed = false;
  if (fs.existsSync(agentsMd)) {
    let t = fs.readFileSync(agentsMd, "utf8");
    const re = new RegExp(`\\n?${esc(start)}[\\s\\S]*?${esc(end)}\\n?`);
    const next = re.test(t) ? t.replace(re, () => block) : t.replace(/\n*$/, "\n") + "\n" + block;
    if (next !== t) { changed = true; if (!dryRun) fs.writeFileSync(agentsMd, next); }
  } else {
    changed = true;
    if (!dryRun) fs.writeFileSync(agentsMd, "# Project instructions for all agents\n\n" + block);
  }

  // ---------- project-level MCP config for enabled agents ----------
  let enabledAgents = [];
  const cfgFile = path.join(root, ".possum-agent.json");
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    enabledAgents = cfg.agents || [];
  } catch { /* no config or invalid - skip agent-specific config */ }

  const mcpEntry = { command: "npx", args: ["-y", "possumagent", "mcp"] };
  const codexSnippet = `[mcp_servers.possumagent]\ncommand = "npx"\nargs = ["-y","possumagent","mcp"]\n`;
  const geminiSnippet = JSON.stringify({
    mcpServers: {
      possumagent: { command: "npx", args: ["-y", "possumagent", "mcp"] },
    },
  }, null, 2);

  // Gemini: .gemini/settings.json (merge, keep other keys and servers)
  if (enabledAgents.includes("gemini") && !dryRun) {
    const geminiDir = path.join(root, ".gemini");
    const geminiFile = path.join(geminiDir, "settings.json");
    let geminiCfg = {};
    let geminiInvalid = false;
    if (fs.existsSync(geminiFile)) {
      try { geminiCfg = JSON.parse(fs.readFileSync(geminiFile, "utf8")); }
      catch {
        geminiInvalid = true;
        console.log("\nWarning: .gemini/settings.json is invalid JSON, skipping Gemini MCP config.");
        console.log("Manual snippet:\n" + geminiSnippet.trim());
      }
    }
    if (!geminiInvalid) {
      geminiCfg.mcpServers = geminiCfg.mcpServers || {};
      if (!geminiCfg.mcpServers.possumagent) {
        geminiCfg.mcpServers.possumagent = mcpEntry;
        fs.mkdirSync(geminiDir, { recursive: true });
        fs.writeFileSync(geminiFile, JSON.stringify(geminiCfg, null, 2) + "\n");
      }
    }
  }

  // Codex: .codex/config.toml (append table, byte-for-byte preservation)
  if (enabledAgents.includes("codex") && !dryRun) {
    const codexDir = path.join(root, ".codex");
    const codexFile = path.join(codexDir, "config.toml");
    let codexText = "";
    let hasPossumagent = false;
    if (fs.existsSync(codexFile)) {
      codexText = fs.readFileSync(codexFile, "utf8");
      hasPossumagent = codexText.includes("[mcp_servers.possumagent]");
    }
    if (!hasPossumagent) {
      const appendix = `\n[mcp_servers.possumagent]\ncommand = "npx"\nargs = ["-y","possumagent","mcp"]\n`;
      fs.mkdirSync(codexDir, { recursive: true });
      fs.writeFileSync(codexFile, codexText + appendix);
      console.log("\nNote: Codex loads project MCP config only for trusted projects.");
    }
  }

  // MCP server entry in hub mcp.json
  const hub = path.join(cwd, ".agents");
  const mcpFile = path.join(hub, "mcp.json");
  let mcpChanged = false;
  if (fs.existsSync(hub) && fs.existsSync(mcpFile)) {
    let mcp;
    try { mcp = JSON.parse(fs.readFileSync(mcpFile, "utf8")); } catch { mcp = { mcpServers: {} }; }
    mcp.mcpServers = mcp.mcpServers || {};
    if (!mcp.mcpServers.possumagent) {
      mcp.mcpServers.possumagent = mcpEntry;
      mcpChanged = true;
      if (!dryRun) fs.writeFileSync(mcpFile, JSON.stringify(mcp, null, 2) + "\n");
    }
  }

  if (!dryRun) {
    // Add .possum-agent-tasks/ to .gitignore via the managed block
    // This is handled by cli.js updateGitignore; here we just mark the dir for gitignore
  }

  // Print copy-paste snippets for reference
  console.log("\nMCP server setup snippets (for reference, project config written above when possible):");
  console.log("\nCodex (~/.codex/config.toml):");
  console.log(codexSnippet.trim());
  console.log("\nGemini CLI (~/.gemini/settings.json):");
  console.log(geminiSnippet.trim());

  // Kilo Code MCP setup: manual path only (kilo.jsonc uses 'mcp' key, not 'mcpServers',
  // and JSONC cannot be safely parsed/modified without a dependency).
  const kiloMcpSnippet = JSON.stringify({
    mcp: {
      possumagent: { type: "local", command: ["npx", "-y", "possumagent", "mcp"], enabled: true },
    },
  }, null, 2);
  console.log("\nKilo Code (~/.config/kilo/kilo.jsonc or .kilo/kilo.jsonc):");
  console.log("Manually add the possumagent server under the 'mcp' key:");
  console.log(kiloMcpSnippet.trim());
  console.log("Do not overwrite existing settings or other MCP servers.");

  return { agentsMdChanged: changed, mcpChanged };
}

function getAgent(root) {
  // Try to read the calling agent from a well-known env or fallback
  return process.env.POSSUM_AGENT_NAME || null;
}

module.exports = {
  redact, writeJsonAtomic, readJsonResult, gitSnapshot, tasksDir, currentPath, taskPath,
  ensureDir, getCurrent, newTask, nextStep, doneStep, taskStatus, taskReport,
  taskResume, taskList, taskClose, taskAbandon, taskStats, taskSetup, getAgent,
  incrementUsage, tools, toolsListPayload,
  MAX_STEPS, MAX_TITLE, MAX_NOTE, TASKS_DIR, CURRENT_FILE,
};

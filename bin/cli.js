#!/usr/bin/env node
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const cp = require("child_process");
const crypto = require("crypto");
const tasks = require("./tasks.js");

// ---------- constants ----------
const CONFIG = ".possum-agent.json";
const LOCAL_DIR = ".agents";
const BACKUP_DIR = ".possum-agent-backup";
const MARK = ".possum-agent-managed";
const GEN = "possum-agent:generated";
const GLOBAL = process.env.POSSUM_AGENT_GLOBAL || path.join(os.homedir(), ".possum-agent");
const CACHE = path.join(GLOBAL, "cache");
const DEFAULT_EXTERNAL = path.join(os.homedir(), "agent-shared");
const PACKS = path.join(__dirname, "..", "templates", "packs");
const SHARE_DIRS = ["skills", "docs", "prompts", "rules"];
const SHARE_ALL = [...SHARE_DIRS, "mcp"];
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");

// ---------- color (dependency-free ANSI, respects NO_COLOR / TTY) ----------
const FORCE_COLOR = process.env.FORCE_COLOR === "1" || process.env.FORCE_COLOR === "true";
const NO_COLOR_ENV = process.env.NO_COLOR !== undefined;
const TERM_DUMB = process.env.TERM === "dumb";
const supportsColor = !NO_COLOR_ENV && (FORCE_COLOR || (process.stdout.isTTY && !TERM_DUMB));

const c = {
  reset: supportsColor ? "\x1b[0m" : "",
  bold: supportsColor ? "\x1b[1m" : "",
  red: supportsColor ? "\x1b[31m" : "",
  green: supportsColor ? "\x1b[32m" : "",
  yellow: supportsColor ? "\x1b[33m" : "",
  cyan: supportsColor ? "\x1b[36m" : "",
  gray: supportsColor ? "\x1b[90m" : "",
};

// ---------- raw terminal input ----------
function enableRawMode() {
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
}
function disableRawMode() {
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
}
function hideCursor() { process.stdout.write("\x1b[?25l"); }
function showCursor() { process.stdout.write("\x1b[?25h"); }
function moveUp(n) { process.stdout.write(`\x1b[${n}A`); }
function clearLine() { process.stdout.write("\x1b[2K\r"); }
function readKey() {
  return new Promise((resolve) => {
    process.stdin.once("data", (chunk) => resolve(chunk.toString()));
  });
}

// ---------- styled prompt helpers ----------
const pTitle = (t) => `${c.bold}${c.cyan}${t}${c.reset}`;
const pQuestion = (t) => `${c.bold}${c.cyan}${t}${c.reset}`;
const pHint = (t) => `${c.gray}${t}${c.reset}`;
const pOption = (o, focused, isSelected) => {
  const box = isSelected ? `${c.green}[x]${c.reset}` : `${c.gray}[ ]${c.reset}`;
  const lab = focused ? `${c.bold}${o.label}${c.reset}` : o.label;
  return `  ${focused ? "> " : "  "}${box} ${lab}`;
};

const BUILTIN = {
  claude:  { dir: ".claude", map: { skills: "skills", docs: "docs", prompts: "commands", rules: "rules" }, file: "CLAUDE.md", mcp: ".mcp.json" },
  cursor:  { dir: ".cursor", map: { skills: "skills", docs: "docs", prompts: "prompts" }, file: null, mcp: ".cursor/mcp.json", convert: "cursor" },
  codex:   { dir: ".codex",  map: { skills: "skills", docs: "docs", prompts: "prompts" }, file: null, mcp: null },
  gemini:  { dir: ".gemini", map: { skills: "skills", docs: "docs", prompts: "commands" }, file: "GEMINI.md", mcp: null },
  copilot: { dir: ".github", map: {}, file: null, mcp: null, convert: "copilot" },
  kilo:  { dir: ".kilo", map: { skills: "skills", rules: "rules", prompts: "commands" }, file: null, mcp: null },
};
const DEFAULT_AGENTS = ["claude", "cursor", "codex", "gemini", "kilo"];

// ---------- args ----------
const root = process.cwd();
const argv = process.argv.slice(2);
const cmd = argv[0] || "help";
const flags = {};
const pos = [];
for (const a of argv.slice(1)) {
  if (a.startsWith("--")) { const [k, ...v] = a.slice(2).split("="); flags[k] = v.length ? v.join("=") : true; }
  else pos.push(a);
}
const DRY = !!flags["dry-run"];
let QUIET = false;
const log = (...a) => console.log(...a);
const say = (m) => { if (!QUIET) console.log(m); };
const act = (msg, fn) => { say(`  ${DRY ? "[dry-run] " : ""}${c.green}${msg}${c.reset}`); if (!DRY) fn(); };
const csv = (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : null);
const expand = (p) => path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------- prompts ----------
let rl, queue = [], waiters = [], closed = false;
const INTERACTIVE = !flags.yes && (process.stdin.isTTY || flags.ask);
function ask(q) {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (l) => (waiters.length ? waiters.shift()(l) : queue.push(l)));
    rl.on("close", () => { closed = true; waiters.splice(0).forEach((w) => w("")); });
  }
  process.stdout.write(pQuestion(q));
  return new Promise((res) => {
    if (queue.length) res(queue.shift().trim());
    else if (closed) res("");
    else waiters.push((l) => res(l.trim()));
  });
}
async function pickOne(title, opts, def = 0) {
  if (!INTERACTIVE) return opts[def].key;
  log(`\n${pTitle(title)}\n`);
  opts.forEach((o, i) => {
    const marker = i === def ? ` ${c.green}[default]${c.reset}` : "";
    log(`  ${i + 1}) ${c.cyan}${o.label}${c.reset}${marker}`);
  });
  for (;;) {
    const a = await ask(`\n${c.cyan}Choose 1-${opts.length}${c.reset} [${def + 1}]: `);
    if (!a) return opts[def].key;
    const n = +a;
    if (n >= 1 && n <= opts.length) return opts[n - 1].key;
  }
}
async function pickManyCheckbox(title, opts, defKeys) {
  if (!INTERACTIVE) return defKeys;
  if (rl) { rl.close(); rl = null; }

  const selected = new Set(defKeys);
  let focused = 0;
  const totalLines = opts.length + 3; // blank + title + options + hint

  const draw = (first) => {
    if (!first) moveUp(totalLines - 1);
    clearLine(); process.stdout.write("\n");
    clearLine(); process.stdout.write(pTitle(title) + "\n");
    opts.forEach((o, i) => {
      clearLine();
      process.stdout.write(pOption(o, i === focused, selected.has(o.key)) + "\n");
    });
    clearLine();
    process.stdout.write(pHint("↑/↓ navigate · Space toggle · Enter confirm · a=all · n=none · Ctrl+C cancel") + "\n");
  };

  enableRawMode();
  process.stdin.resume();
  hideCursor();

  try {
    draw(true);
    for (;;) {
      const key = await readKey();

      if (key === "\x03") { // Ctrl+C
        showCursor();
        process.stdout.write("\n");
        disableRawMode();
        throw new Error("cancelled");
      }
      if (key === "\x1b[A") { focused = (focused - 1 + opts.length) % opts.length; draw(); }
      else if (key === "\x1b[B") { focused = (focused + 1) % opts.length; draw(); }
      else if (key === " ") {
        const k = opts[focused].key;
        selected.has(k) ? selected.delete(k) : selected.add(k);
        draw();
      }
      else if (key === "\r" || key === "\n") {
        showCursor();
        process.stdout.write("\n");
        disableRawMode();
        return [...selected];
      }
      else if (key === "a" || key === "A") {
        opts.forEach((o) => selected.add(o.key));
        draw();
      }
      else if (key === "n" || key === "N") {
        selected.clear();
        draw();
      }
    }
  } finally {
    showCursor();
    disableRawMode();
  }
}
async function yesNo(q, def) {
  if (!INTERACTIVE) return def;
  const a = (await ask(pQuestion(q) + ` [${def ? c.green + "Y" + c.reset + "/" + c.gray + "n" + c.reset : c.gray + "y" + c.reset + "/" + c.red + "N" + c.reset}]: `)).toLowerCase();
  return a ? a.startsWith("y") : def;
}

// ---------- config ----------
const managed = new Set();
const defaults = () => ({
  version: 2, mode: "local", hub: LOCAL_DIR, agents: [...DEFAULT_AGENTS], linkMode: "link",
  share: ["skills", "docs"], layers: false, sources: [], custom: {}, managed: [], packs: {},
  backup: true, gitignore: true, index: true,
});
function loadCfg() {
  const f = path.join(root, CONFIG);
  let c = null;
  if (fs.existsSync(f)) c = Object.assign(defaults(), JSON.parse(fs.readFileSync(f, "utf8")));
  else if (fs.existsSync(path.join(root, LOCAL_DIR))) c = defaults();
  managed.clear();
  if (c) (c.managed || []).forEach((x) => managed.add(x));
  return c;
}
function saveCfg(c) {
  c.managed = [...managed].sort();
  if (!DRY) fs.writeFileSync(path.join(root, CONFIG), JSON.stringify(c, null, 2) + "\n");
}
function need() {
  const c = loadCfg();
  if (!c) throw new Error("not set up here. Run: possum-agent init");
  return c;
}
const hubPath = (c) => (path.isAbsolute(c.hub) ? c.hub : path.join(root, c.hub));
const agentSpec = (c, n) => c.custom[n] || BUILTIN[n];
const allAgentNames = (c) => [...new Set([...Object.keys(BUILTIN), ...Object.keys(c.custom)])];

// ---------- fs helpers ----------
const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const rel = (p) => path.relative(root, p).split(path.sep).join("/");
const display = (p) => {
  const r = path.relative(root, p);
  if (!r.startsWith("..") && !path.isAbsolute(r)) return r.split(path.sep).join("/") || ".";
  return p.startsWith(os.homedir()) ? "~" + p.slice(os.homedir().length) : p;
};
const listDir = (d) => { try { return fs.readdirSync(d).filter((n) => !n.startsWith(".")).sort(); } catch { return []; } };
const mark = (p) => managed.add(rel(p));
const unmark = (p) => managed.delete(rel(p));
function copyDir(src, dest, overwrite) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === MARK || e.name === ".git") continue;
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d, overwrite);
    else if (overwrite || !fs.existsSync(d)) fs.copyFileSync(s, d);
  }
}
function symlinkTo(src, dest, isDir) {
  const inside = !path.relative(root, src).startsWith("..") && !path.isAbsolute(path.relative(root, src));
  const target = process.platform === "win32" || !inside ? src : path.relative(path.dirname(dest), src);
  fs.symlinkSync(target, dest, isDir ? (process.platform === "win32" ? "junction" : "dir") : "file");
}
const backups = [];
function backup(p) {
  const dest = path.join(root, BACKUP_DIR, STAMP, rel(p));
  act(`backup ${rel(p)} -> ${rel(dest)}`, () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(p, dest);
    backups.push(rel(p));
  });
}
function flushBackupManifest() {
  if (!backups.length || DRY) return;
  const f = path.join(root, BACKUP_DIR, STAMP, "manifest.json");
  fs.writeFileSync(f, JSON.stringify({ items: backups }, null, 2));
}
const rmAny = (p) => {
  const st = lstat(p);
  if (!st) return;
  if (st.isSymbolicLink() || st.isFile()) fs.unlinkSync(p);
  else fs.rmSync(p, { recursive: true, force: true });
};

// Make room at dest. Returns true when dest is free.
function clearTarget(c, dest) {
  const st = lstat(dest);
  if (!st) return true;
  const r = rel(dest);
  if (st.isSymbolicLink()) { act(`unlink ${r}`, () => fs.unlinkSync(dest)); return true; }
  if (st.isDirectory()) {
    if (fs.existsSync(path.join(dest, MARK)) || managed.has(r)) { act(`refresh ${r}`, () => fs.rmSync(dest, { recursive: true, force: true })); return true; }
    if (fs.readdirSync(dest).length === 0) { act(`remove empty ${r}`, () => fs.rmdirSync(dest)); return true; }
  } else if (managed.has(r)) { act(`refresh ${r}`, () => fs.unlinkSync(dest)); return true; }
  if (c.backup) { backup(dest); return true; }
  say(`  skip ${r} (already exists, backup is off)`);
  return false;
}
function placeDir(c, src, dest) {
  if (!clearTarget(c, dest)) return;
  act(`${c.linkMode} ${rel(dest)} -> ${display(src)}`, () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const copy = () => { copyDir(src, dest, true); fs.writeFileSync(path.join(dest, MARK), "managed by possum-agent\n"); };
    if (c.linkMode === "link") { try { symlinkTo(src, dest, true); } catch { copy(); say("    (links blocked, copied instead)"); } }
    else copy();
  });
  mark(dest);
}
function placeFile(c, src, dest) {
  if (!fs.existsSync(src)) return;
  if (!clearTarget(c, dest)) return;
  act(`${c.linkMode} ${rel(dest)} -> ${display(src)}`, () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (c.linkMode === "link") { try { symlinkTo(src, dest, false); } catch { fs.copyFileSync(src, dest); say("    (links blocked, copied instead)"); } }
    else fs.copyFileSync(src, dest);
  });
  mark(dest);
}
// Real folder with one link/copy per item. Later sources override earlier ones.
function linkMerged(c, srcs, dest) {
  if (!clearTarget(c, dest)) return;
  act(`merge ${rel(dest)} <- ${srcs.map(display).join(" + ")}`, () => {
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, MARK), "managed by possum-agent\n");
    const items = new Map();
    for (const s of srcs) for (const n of listDir(s)) items.set(n, path.join(s, n));
    for (const [n, p] of items) {
      const d = path.join(dest, n);
      const isDir = fs.statSync(p).isDirectory();
      try { if (c.linkMode !== "link") throw 0; symlinkTo(p, d, isDir); }
      catch { isDir ? copyDir(p, d, true) : fs.copyFileSync(p, d); }
    }
  });
  mark(dest);
}
function writeGenerated(c, dest, content) {
  const st = lstat(dest);
  const r = rel(dest);
  if (st) {
    const ours = st.isSymbolicLink() || managed.has(r) || (st.isFile() && fs.readFileSync(dest, "utf8").includes(GEN));
    if (ours) act(`regenerate ${r}`, () => fs.unlinkSync(dest));
    else if (c.backup) backup(dest);
    else { say(`  skip ${r} (already exists)`); return; }
  } else say(`  ${DRY ? "[dry-run] " : ""}generate ${r}`);
  if (!DRY) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, content); }
  mark(dest);
}

// ---------- skills ----------
function parseSkill(t) {
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  let body = t;
  if (m) {
    body = m[2];
    for (const l of m[1].split(/\r?\n/)) {
      const k = l.match(/^(\w[\w-]*):\s*(.*)$/);
      if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: body.trim() };
}
const layerSrcs = (c, s) => (c.layers ? [path.join(GLOBAL, s), path.join(hubPath(c), s)] : [path.join(hubPath(c), s)]);
function skillMap(c) {
  const m = new Map();
  for (const s of layerSrcs(c, "skills"))
    for (const n of listDir(s)) {
      const f = path.join(s, n, "SKILL.md");
      if (!fs.existsSync(f)) continue;
      const { meta, body } = parseSkill(fs.readFileSync(f, "utf8"));
      m.set(n, { name: meta.name || n, description: meta.description || "", body, file: f, global: s.startsWith(GLOBAL) && c.layers && s !== path.join(hubPath(c), "skills") });
    }
  return m;
}

// ---------- generated formats ----------
function genCursor(c, dir) {
  if (!c.share.includes("skills")) return;
  const want = new Set();
  for (const [n, s] of skillMap(c)) {
    const f = path.join(dir, `skill-${n}.mdc`);
    want.add(f);
    writeGenerated(c, f, `---\ndescription: ${s.description || n}\nalwaysApply: false\n---\n<!-- ${GEN} from skills/${n}/SKILL.md. Edit the source, not this file. -->\n${s.body}\n`);
  }
  for (const n of listDir(dir)) {
    const f = path.join(dir, n);
    if (/^skill-.*\.mdc$/.test(n) && !want.has(f) && fs.readFileSync(f, "utf8").includes(GEN)) {
      act(`remove stale ${rel(f)}`, () => fs.unlinkSync(f));
      unmark(f);
    }
  }
}
function genCopilot(c) {
  const hub = hubPath(c);
  const base = fs.existsSync(path.join(hub, "AGENTS.md")) ? fs.readFileSync(path.join(hub, "AGENTS.md"), "utf8") : "";
  let out = `<!-- ${GEN}. Edit AGENTS.md in the shared folder, not this file. -->\n${base.trim()}\n`;
  if (c.share.includes("skills") && !base.includes(IDX_START)) {
    out += "\n## Skills\n\n";
    for (const [n, s] of skillMap(c)) out += `- **${n}**: ${s.description} (read ${display(s.file)})\n`;
  }
  writeGenerated(c, path.join(root, ".github", "copilot-instructions.md"), out);
}

// ---------- sync ----------
function sharedSection(c) {
  const h = c.mode === "local" ? c.hub + "/" : hubPath(c) + "/";
  const L = ["## Shared agent resources", "", `All agents share one folder: \`${h}\``, ""];
  if (c.share.includes("skills")) L.push(`- Skills: \`${h}skills/<name>/SKILL.md\`. Open a skill only when the task matches (see the index below).`);
  if (c.share.includes("docs")) L.push(`- Docs: \`${h}docs/\`. Read a doc only when the task needs it.`);
  if (c.share.includes("prompts")) L.push(`- Prompts: \`${h}prompts/\``);
  if (c.share.includes("rules")) L.push(`- Rules: \`${h}rules/\``);
  if (c.share.includes("mcp")) L.push(`- MCP servers: \`${h}mcp.json\``);
  L.push("", "Do not duplicate these into agent-specific folders. Edit the shared folder only.");
  return L.join("\n") + "\n";
}
function ensureHub(c) {
  const hub = hubPath(c);
  if (!fs.existsSync(hub)) act(`create ${display(hub)}`, () => fs.mkdirSync(hub, { recursive: true }));
  for (const s of SHARE_DIRS.filter((x) => c.share.includes(x))) {
    const d = path.join(hub, s);
    if (!fs.existsSync(d)) act(`create ${display(d)}`, () => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, ".gitkeep"), ""); });
  }
  const md = path.join(hub, "AGENTS.md");
  if (!fs.existsSync(md)) act(`write ${display(md)}`, () => fs.writeFileSync(md, "# Project instructions for all agents\n\n" + sharedSection(c)));
  const mcp = path.join(hub, "mcp.json");
  if (c.share.includes("mcp") && !fs.existsSync(mcp)) act(`write ${display(mcp)}`, () => fs.writeFileSync(mcp, '{\n  "mcpServers": {}\n}\n'));
  if (c.layers) for (const s of SHARE_DIRS.filter((x) => c.share.includes(x))) fs.mkdirSync(path.join(GLOBAL, s), { recursive: true });
}
// ---------- token saving: index ----------
const IDX_START = "<!-- possum-agent:index:start -->";
const IDX_END = "<!-- possum-agent:index:end -->";
const idxRe = () => new RegExp(`${esc(IDX_START)}[\\s\\S]*?${esc(IDX_END)}`);
function walkFiles(d, out = []) {
  let es = [];
  try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(d, e.name);
    e.isDirectory() ? walkFiles(p, out) : out.push(p);
  }
  return out;
}
const firstHeading = (f, fb) => { try { const m = fs.readFileSync(f, "utf8").match(/^#\s+(.+)$/m); return m ? m[1].trim() : fb; } catch { return fb; } };
function buildIndex(c) {
  const hub = hubPath(c);
  const h = c.mode === "local" ? c.hub + "/" : hub + "/";
  const L = [IDX_START];
  if (c.share.includes("skills")) {
    L.push("## Skill index", "", "Open a skill's SKILL.md only when the task matches its description.", "");
    const sk = skillMap(c);
    if (!sk.size) L.push("(no skills yet)");
    for (const [n, s2] of sk) {
      const p = s2.file.startsWith(hub) ? `${h}skills/${n}/SKILL.md` : display(s2.file);
      const d = s2.description.length > 120 ? s2.description.slice(0, 117) + "..." : s2.description;
      L.push(`- \`${n}\`: ${d} (${p})`);
    }
  }
  if (c.share.includes("docs")) {
    const base = path.join(hub, "docs");
    const docs = walkFiles(base).filter((f) => /\.(md|mdx|txt)$/i.test(f));
    if (docs.length) {
      L.push("", "## Doc index", "", "Read a doc only when the task needs it.", "");
      for (const f of docs) {
        const r = path.relative(base, f).split(path.sep).join("/");
        L.push(`- ${firstHeading(f, r)} (${h}docs/${r})`);
      }
    }
  }
  L.push(IDX_END);
  return L.join("\n");
}
function updateIndex(c) {
  const f = path.join(hubPath(c), "AGENTS.md");
  if (!fs.existsSync(f)) return;
  const old = fs.readFileSync(f, "utf8");
  let next;
  if (c.index === false) next = old.replace(new RegExp(`\\n*${esc(IDX_START)}[\\s\\S]*?${esc(IDX_END)}\\n*`), "\n");
  else {
    const block = buildIndex(c);
    next = idxRe().test(old) ? old.replace(idxRe(), () => block) : old.replace(/\n*$/, "\n") + "\n" + block + "\n";
  }
  if (next !== old) act(`${c.index === false ? "remove" : "update"} index in ${display(f)}`, () => fs.writeFileSync(f, next));
}

function syncAgent(c, name) {
  const spec = agentSpec(c, name);
  if (!spec) { log(`  unknown agent: ${name}`); return; }
  say(`${name}:`);
  const hub = hubPath(c);
  for (const s of SHARE_DIRS) {
    if (!c.share.includes(s)) continue;
    const sub = spec.map && spec.map[s];
    if (!sub) continue;
    const dest = path.join(root, spec.dir, sub);
    if (c.layers) linkMerged(c, layerSrcs(c, s), dest);
    else placeDir(c, path.join(hub, s), dest);
  }
  if (spec.convert === "cursor") {
    const rules = path.join(root, ".cursor", "rules");
    if (c.share.includes("rules")) linkMerged(c, layerSrcs(c, "rules"), rules);
    genCursor(c, rules);
  }
  if (spec.convert === "copilot") genCopilot(c);
  if (spec.file) placeFile(c, path.join(hub, "AGENTS.md"), path.join(root, spec.file));
  if (spec.mcp && c.share.includes("mcp")) placeFile(c, path.join(hub, "mcp.json"), path.join(root, spec.mcp));
}
const GI_START = "# >>> possum-agent (generated)";
const GI_END = "# <<< possum-agent";
function updateGitignore(c, remove) {
  if (!remove && !c.gitignore) return;
  const f = path.join(root, ".gitignore");
  if (!remove && !fs.existsSync(path.join(root, ".git")) && !fs.existsSync(f)) return;
  if (remove && !fs.existsSync(f)) return;
  let t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  t = t.replace(new RegExp(`\\n?${esc(GI_START)}[\\s\\S]*?${esc(GI_END)}\\n?`), "\n");
  if (!remove) {
    const lines = [BACKUP_DIR + "/", tasks.TASKS_DIR + "/"];
    if (c.mode === "external" || c.layers) { lines.push(CONFIG); [...managed].sort().forEach((p) => lines.push("/" + p)); }
    t = t.replace(/\n*$/, "\n") + `\n${GI_START}\n${lines.join("\n")}\n${GI_END}\n`;
  }
  act(`update .gitignore`, () => fs.writeFileSync(f, t.replace(/^\n+/, "")));
}
function syncAll(c, only) {
  ensureHub(c);
  updateIndex(c);
  const names = only && only.length ? only : c.agents;
  for (const n of names) syncAgent(c, n);
  placeFile(c, path.join(hubPath(c), "AGENTS.md"), path.join(root, "AGENTS.md"));
  updateGitignore(c);
  saveCfg(c);
  flushBackupManifest();
}

// ---------- removal ----------
function agentPaths(c, name) {
  const spec = agentSpec(c, name);
  const out = [];
  for (const sub of Object.values(spec.map || {})) out.push(path.join(root, spec.dir, sub));
  if (spec.file) out.push(path.join(root, spec.file));
  if (spec.mcp) out.push(path.join(root, spec.mcp));
  if (spec.convert === "cursor") out.push(path.join(root, ".cursor", "rules"));
  if (spec.convert === "copilot") out.push(path.join(root, ".github", "copilot-instructions.md"));
  return out;
}
function removeIfOurs(p) {
  const st = lstat(p);
  if (!st) { unmark(p); return; }
  const r = rel(p);
  if (st.isSymbolicLink()) act(`remove ${r}`, () => fs.unlinkSync(p));
  else if (st.isDirectory()) {
    if (fs.existsSync(path.join(p, MARK))) act(`remove ${r}`, () => fs.rmSync(p, { recursive: true, force: true }));
    else if (r === ".cursor/rules") {
      for (const n of listDir(p)) {
        const f = path.join(p, n);
        if (/^skill-.*\.mdc$/.test(n) && fs.readFileSync(f, "utf8").includes(GEN)) { act(`remove ${rel(f)}`, () => fs.unlinkSync(f)); unmark(f); }
      }
      if (!DRY && fs.readdirSync(p).length === 0) fs.rmdirSync(p);
    } else return;
  } else if (managed.has(r) || fs.readFileSync(p, "utf8").includes(GEN)) act(`remove ${r}`, () => fs.unlinkSync(p));
  else return;
  unmark(p);
}
function removeAgent(c, name) {
  say(`${name}:`);
  const spec = agentSpec(c, name);
  for (const p of agentPaths(c, name)) removeIfOurs(p);
  for (const m of [...managed]) if (m.startsWith(spec.dir + "/") && !lstat(path.join(root, m))) managed.delete(m);
  const d = path.join(root, spec.dir);
  if (fs.existsSync(d) && fs.readdirSync(d).length === 0) act(`remove empty ${spec.dir}`, () => fs.rmdirSync(d));
}

// ---------- migrate ----------
function findExisting(c) {
  const found = [];
  const seen = new Set();
  const hub = hubPath(c);
  const consider = (agent, share, dir, filter, rootLevel) => {
    const st = lstat(dir);
    if (!st || !st.isDirectory() || fs.existsSync(path.join(dir, MARK)) || managed.has(rel(dir))) return;
    if (path.resolve(dir) === path.resolve(path.join(hub, share))) return;
    const entries = listDir(dir).filter((n) => !(filter && !filter(path.join(dir, n), n)));
    if (entries.length && !seen.has(dir)) { seen.add(dir); found.push({ agent, share, dir, entries, rootLevel: !!rootLevel, linked: c.agents.includes(agent) }); }
  };
  for (const a of allAgentNames(c)) {
    const spec = agentSpec(c, a);
    if (!spec) continue;
    for (const s2 of SHARE_DIRS) if (c.share.includes(s2) && spec.map && spec.map[s2]) consider(a, s2, path.join(root, spec.dir, spec.map[s2]));
    if (spec.convert === "cursor" && c.share.includes("rules"))
      consider(a, "rules", path.join(root, ".cursor", "rules"), (p2) => { const s3 = lstat(p2); return s3 && s3.isFile() ? !fs.readFileSync(p2, "utf8").includes(GEN) : true; });
  }
  for (const s2 of SHARE_DIRS) if (c.share.includes(s2)) consider("project", s2, path.join(root, s2), null, true);
  return found;
}
function findInstructions() {
  for (const n of ["AGENTS.md", "CLAUDE.md", "GEMINI.md"]) {
    const p = path.join(root, n);
    const st = lstat(p);
    if (st && st.isFile() && !managed.has(n)) { const t = fs.readFileSync(p, "utf8"); if (t.trim()) return { file: n, text: t }; }
  }
  return null;
}
function hashPath(p) {
  const h = crypto.createHash("sha1");
  if (fs.statSync(p).isFile()) { h.update(fs.readFileSync(p)); return h.digest("hex"); }
  for (const f of walkFiles(p).sort()) { h.update(path.relative(p, f)); h.update(fs.readFileSync(f)); }
  return h.digest("hex");
}
function renamed(name, agent) {
  const ext = path.extname(name);
  return `${name.slice(0, name.length - ext.length)}-from-${agent}${ext}`;
}
function countConflicts(c, selected) {
  const hub = hubPath(c);
  let n = 0;
  for (const f of selected) for (const e of f.entries) {
    const dest = path.join(hub, f.share, e);
    if (fs.existsSync(dest) && hashPath(dest) !== hashPath(path.join(f.dir, e))) n++;
  }
  return n;
}
async function chooseImports(c, found) {
  if (!found.length || flags["no-migrate"]) return [];
  log("\nFound existing content in this project:");
  const label = (f) => `${f.agent}: ${rel(f.dir)} (${f.entries.length} item${f.entries.length === 1 ? "" : "s"})` + (f.rootLevel ? " [your own folder, original stays]" : f.linked ? "" : " [agent not selected, original stays]");
  const defs = found.map((f, i) => (f.rootLevel ? null : String(i))).filter((x) => x !== null);
  let keys;
  if (INTERACTIVE && !flags.migrate)
    keys = await pickManyCheckbox("Copy which of these into the shared folder?", found.map((f, i) => ({ key: String(i), label: label(f) })), defs);
  else {
    keys = found.map((f, i) => (f.rootLevel && !flags["include-root"] ? null : String(i))).filter((x) => x !== null);
    found.forEach((f, i) => log(`  ${keys.includes(String(i)) ? "copy " : "skip "} ${label(f)}`));
    if (found.some((f) => f.rootLevel) && !flags["include-root"]) log("  (add --include-root to also copy your own project-level folders)");
  }
  return keys.map((k) => found[+k]);
}
async function pickPolicy(c, selected) {
  const v = flags["on-conflict"];
  if (v) { if (!["keep", "rename", "overwrite"].includes(v)) throw new Error("--on-conflict must be keep, rename or overwrite"); return v; }
  const n = countConflicts(c, selected);
  if (!n || !INTERACTIVE) return "keep";
  return pickOne(`${n} item(s) already exist in the shared folder with different content. What should happen?`, [
    { key: "keep", label: "Keep the shared version (your original stays in backup)" },
    { key: "rename", label: "Copy yours under a new name (name-from-agent)" },
    { key: "overwrite", label: "Overwrite the shared version with yours" },
  ], 0);
}
function importExisting(c, selected, policy = "keep") {
  const hub = hubPath(c);
  const r = { copied: 0, identical: 0, kept: 0 };
  for (const f of selected) for (const e of f.entries) {
    const src = path.join(f.dir, e);
    let dest = path.join(hub, f.share, e);
    if (fs.existsSync(dest)) {
      if (hashPath(dest) === hashPath(src)) { r.identical++; continue; }
      if (policy === "keep") { say(`  kept shared ${f.share}/${e} (yours stays in backup or in place)`); r.kept++; continue; }
      if (policy === "rename") dest = path.join(hub, f.share, renamed(e, f.agent));
    }
    act(`copy ${rel(src)} -> ${display(dest)}`, () => {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      fs.statSync(src).isDirectory() ? copyDir(src, dest, true) : fs.copyFileSync(src, dest);
    });
    r.copied++;
  }
  return r;
}
function summarizeImport(c, r) {
  log(`\nCopied ${r.copied} existing item(s) into ${display(hubPath(c))}` + (r.identical ? `, ${r.identical} already identical` : "") + (r.kept ? `, ${r.kept} kept as in the shared folder` : "") + ".");
}

// ---------- sources ----------
const git = (args, cwd) => cp.execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-\.]+))?$/;

function npmViewVersion() {
  try {
    const out = cp.execFileSync("npm", ["view", "possumagent", "version"], {
      stdio: ["pipe", "pipe", "pipe"],
      encoding: "utf8",
      timeout: 10000,
    });
    const v = out.trim();
    if (!v || !SEMVER_RE.test(v)) return null;
    return v;
  } catch {
    return null;
  }
}

function parseSemver(v) {
  const m = v.match(SEMVER_RE);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : null,
  };
}

function versionCompare(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (const key of ["major", "minor", "patch"]) {
    if (pa[key] < pb[key]) return -1;
    if (pa[key] > pb[key]) return 1;
  }
  if (pa.pre === null && pb.pre === null) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const va = pa.pre[i];
    const vb = pb.pre[i];
    if (va === undefined) return -1;
    if (vb === undefined) return 1;
    const na = Number(va);
    const nb = Number(vb);
    if (Number.isNaN(na) && Number.isNaN(nb)) {
      if (va < vb) return -1;
      if (va > vb) return 1;
    } else if (Number.isNaN(na)) {
      return 1;
    } else if (Number.isNaN(nb)) {
      return -1;
    } else if (na < nb) {
      return -1;
    } else if (na > nb) {
      return 1;
    }
  }
  return 0;
}

function sourceDir(spec, fetch) {
  const local = expand(spec);
  if (fs.existsSync(local)) return local;
  let url = spec, ref = null;
  const m = spec.match(/^github:([^#]+)(?:#(.+))?$/);
  if (m) { url = `https://github.com/${m[1]}.git`; ref = m[2] || null; }
  else { const h = spec.split("#"); url = h[0]; ref = h[1] || null; }
  const dir = path.join(CACHE, crypto.createHash("sha1").update(url + (ref || "")).digest("hex").slice(0, 10));
  if (!fetch) return fs.existsSync(dir) ? dir : null;
  if (DRY) { say(`  [dry-run] fetch ${url}`); return fs.existsSync(dir) ? dir : null; }
  try {
    if (fs.existsSync(path.join(dir, ".git"))) git(["pull", "--ff-only", "-q"], dir);
    else { fs.mkdirSync(CACHE, { recursive: true }); git(["clone", "--depth", "1", ...(ref ? ["--branch", ref] : []), "-q", url, dir]); }
  } catch (e) { throw new Error(`could not fetch ${spec}: ${(e.stderr || e.message).toString().trim().split("\n")[0]}`); }
  return dir;
}
function sourceItems(dir) {
  const items = [];
  let any = false;
  for (const k of SHARE_DIRS) {
    const d = path.join(dir, k);
    if (fs.existsSync(d)) { any = true; for (const n of listDir(d)) items.push({ kind: k, name: n, path: path.join(d, n) }); }
  }
  if (!any) {
    if (fs.existsSync(path.join(dir, "SKILL.md"))) items.push({ kind: "skills", name: path.basename(dir), path: dir });
    else for (const n of listDir(dir)) if (fs.existsSync(path.join(dir, n, "SKILL.md"))) items.push({ kind: "skills", name: n, path: path.join(dir, n) });
  }
  return items;
}
function copyItem(c, it, overwrite) {
  const dest = path.join(hubPath(c), it.kind, it.name);
  if (fs.existsSync(dest) && !overwrite) { say(`  kept existing ${it.kind}/${it.name} (use --force to replace)`); return false; }
  act(`${fs.existsSync(dest) ? "replace" : "add"} ${it.kind}/${it.name}`, () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.statSync(it.path).isDirectory() ? copyDir(it.path, dest, true) : fs.copyFileSync(it.path, dest);
  });
  return true;
}
function findAvailable(c) {
  const out = [];
  for (const k of SHARE_DIRS) for (const n of listDir(path.join(GLOBAL, k))) out.push({ kind: k, name: n, path: path.join(GLOBAL, k, n), from: "global" });
  for (const s of c.sources) {
    const d = sourceDir(s.spec, false);
    if (d) for (const it of sourceItems(d)) out.push({ ...it, from: s.spec });
  }
  return out;
}
const splitName = (s) => (s.includes("/") ? s.split("/") : ["skills", s]);

// ---------- pack management ----------
function packDir(name) {
  return path.join(PACKS, name);
}

const PACK_NAME_RE = /^[a-z][a-z0-9-]*$/;

function packAvailable() {
  const out = [];
  try {
    for (const n of fs.readdirSync(PACKS)) {
      const d = path.join(PACKS, n);
      if (!PACK_NAME_RE.test(n)) continue;
      try { if (fs.lstatSync(d).isDirectory()) out.push(n); } catch { }
    }
  } catch { return out; }
  return out.sort();
}

function packItemsInHub(c, name) {
  const pdir = packDir(name);
  const items = {};
  const hub = hubPath(c);
  for (const k of SHARE_DIRS) {
    if (!c.share.includes(k)) continue;
    const d = path.join(pdir, k);
    if (!fs.existsSync(d)) continue;
    for (const f of walkFiles(d)) {
      const rel = path.relative(d, f).split(path.sep).join("/");
      items[k + "/" + rel] = f;
    }
  }
  return items;
}

function packList(c) {
  const available = packAvailable();
  const installed = c.packs || {};
  log("Available packs:");
  if (!available.length) log("  (none)");
  for (const n of available) {
    const pdir = path.join(PACKS, n);
    const parts = [];
    for (const k of SHARE_DIRS) {
      const d = path.join(pdir, k);
      if (!fs.existsSync(d)) continue;
      const names = listDir(d);
      if (names.length) parts.push(k + ": " + names.join(", "));
    }
    const mark = installed[n] ? " [installed]" : "";
    log(`  ${n}${mark}${parts.length ? " — " + parts.join("; ") : ""}`);
  }
  log("");
  log("Installed packs:");
  const installedNames = Object.keys(installed).sort();
  if (!installedNames.length) log("  (none)");
  for (const n of installedNames) {
    const info = installed[n];
    const fileCount = info && info.files ? Object.keys(info.files).length : 0;
    log(`  ${n} (${fileCount} file${fileCount === 1 ? "" : "s"})`);
  }
}

function packAdd(c, name) {
  const available = packAvailable();
  if (!available.includes(name)) throw new Error(`unknown pack: ${name}. Options: ${available.join(", ")}`);
  const installed = c.packs || {};
  if (installed[name]) throw new Error(`pack "${name}" is already installed. Use 'possum-agent pack remove ${name}' first.`);

  const policy = flags["on-conflict"] || "keep";
  if (!["keep", "rename", "overwrite"].includes(policy)) throw new Error("--on-conflict must be keep, rename or overwrite");

  const items = packItemsInHub(c, name);
  const installedFiles = {};
  let added = 0;

  for (const [rel, srcPath] of Object.entries(items)) {
    const dest = path.join(hubPath(c), rel);
    let useDest = dest;
    let skip = false;

    if (fs.existsSync(dest)) {
      if (policy === "keep") {
        say(`  kept existing ${rel} (pack ${name})`);
        skip = true;
      } else if (policy === "rename") {
        const parts = rel.split("/");
        const base = parts.pop();
        const ext = path.extname(base);
        const nameOnly = base.slice(0, base.length - ext.length);
        useDest = path.join(path.dirname(dest), `${nameOnly}-from-${name}${ext}`);
      } else if (policy === "overwrite") {
        if (c.backup) backup(dest);
      }
    }

    if (skip) continue;

    act(`add ${rel} from pack ${name}`, () => {
      fs.mkdirSync(path.dirname(useDest), { recursive: true });
      if (fs.existsSync(useDest) && useDest !== dest) fs.rmSync(useDest, { recursive: true, force: true });
      fs.copyFileSync(srcPath, useDest);
    });

    const trackPath = useDest === dest ? rel : path.relative(hubPath(c), useDest).split(path.sep).join("/");
    if (!DRY) installedFiles[trackPath] = hashPath(useDest);
    added++;
  }

  c.packs = c.packs || {};
  c.packs[name] = { files: installedFiles };
  syncAll(c);
  log(`Added pack "${name}" (${added} file${added === 1 ? "" : "s"}).`);
}

async function packRemove(c, name) {
  const installed = c.packs || {};
  if (!installed[name]) throw new Error(`pack "${name}" is not installed. Run 'possum-agent pack list' to see installed packs.`);

  if (!flags.yes && !DRY && !(INTERACTIVE && (await yesNo(`Remove pack "${name}"?`, false)))) {
    throw new Error("not removed (use --yes to confirm)");
  }

  const info = installed[name];
  const files = info && info.files ? info.files : {};
  let removed = 0;
  let preserved = 0;
  const dirsToCheck = new Set();

  for (const [rel, expectedHash] of Object.entries(files)) {
    const full = path.join(hubPath(c), rel);
    const st = lstat(full);
    if (!st) continue;

    if (st.isSymbolicLink() || st.isFile()) {
      if (hashPath(full) === expectedHash) {
        act(`remove ${rel}`, () => {
          fs.unlinkSync(full);
        });
        dirsToCheck.add(path.dirname(full));
        removed++;
      } else {
        say(`  preserved modified ${rel}`);
        preserved++;
      }
    }
  }

  const sortedDirs = [...dirsToCheck].sort((a, b) => b.length - a.length);
  for (const d of sortedDirs) {
    let cur = d;
    while (cur && cur !== hubPath(c)) {
      try {
        const entries = fs.readdirSync(cur).filter((n) => !n.startsWith("."));
        if (entries.length === 0) {
          act(`remove empty ${path.relative(hubPath(c), cur) || "."}`, () => fs.rmdirSync(cur));
          cur = path.dirname(cur);
        } else {
          break;
        }
      } catch { break; }
    }
  }

  delete c.packs[name];
  saveCfg(c);
  syncAll(c);
  log(`Removed pack "${name}" (${removed} file${removed === 1 ? "" : "s"} removed, ${preserved} preserved).`);
}

async function packCmd() {
  const sub = pos[0] || "list";
  const c = need();
  if (sub === "list") {
    packList(c);
  } else if (sub === "add") {
    if (!pos[1]) throw new Error("usage: possum-agent pack add <name>");
    packAdd(c, pos[1]);
  } else if (sub === "remove") {
    if (!pos[1]) throw new Error("usage: possum-agent pack remove <name> [--yes]");
    await packRemove(c, pos[1]);
  } else {
    throw new Error(`unknown pack command: ${sub}. Use: list, add <name>, remove <name>`);
  }
}

function validate(c) {
  let errors = 0, warns = 0;
  const err = (m) => { errors++; log(`  ${c.red}ERROR${c.reset}  ${m}`); };
  const warn = (m) => { warns++; log(`  ${c.yellow}WARN${c.reset}   ${m}`); };
  const words = (t) => t.split(/\s+/).filter(Boolean).length;
  const knownFields = new Set(["name", "description"]);

  c = c || need();

  const sources = layerSrcs(c, "skills");
  for (const s of sources) {
    if (!fs.existsSync(s)) continue;
    const global = s.startsWith(GLOBAL) && c.layers && s !== path.join(hubPath(c), "skills");
    const label = global ? "global skills" : "skills";
    for (const n of listDir(s)) {
      const f = path.join(s, n, "SKILL.md");
      const full = label + "/" + n;

      if (!fs.existsSync(f)) {
        err(full + " has no SKILL.md");
        continue;
      }

      let content;
      try { content = fs.readFileSync(f, "utf8"); } catch {
        err(full + "/SKILL.md is unreadable");
        continue;
      }

      const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      const hasFrontMatter = !!fm;
      let meta = {};
      let body = content;

      if (hasFrontMatter) {
        body = fm[2];
        meta = {};
        for (const l of fm[1].split(/\r?\n/)) {
          const k = l.match(/^(\w[\w-]*):\s*(.*)$/);
          if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, "");
        }
      } else if (content.trimStart().startsWith("---")) {
        err(full + "/SKILL.md has malformed front matter delimiters");
      }

      if (!hasFrontMatter) {
        warn(full + "/SKILL.md has no front matter (name and description are recommended)");
      }

      if (hasFrontMatter) {
        if (!meta.name) err(full + "/SKILL.md: front matter exists but name is missing");
        if (!meta.description) err(full + "/SKILL.md: front matter exists but description is missing");
        if (meta.name && meta.name !== n) err(full + "/SKILL.md: header name \"" + meta.name + "\" differs from folder name \"" + n + "\"");

        for (const key of Object.keys(meta)) {
          if (!knownFields.has(key)) {
            warn(full + "/SKILL.md: unknown metadata field \"" + key + "\"");
          }
        }
      }

      if (!body || body.trim().length === 0) {
        warn(full + "/SKILL.md: empty body (no rules defined)");
      }

      if (words(body) > 1500) {
        warn(full + "/SKILL.md: body is " + words(body) + " words (limit 1500)");
      }

      if (meta.description && meta.description.length > 200) {
        warn(full + "/SKILL.md: description is " + meta.description.length + " characters (limit 200)");
      }
    }
  }

  if (errors) {
    log("\n" + errors + " error(s).");
    process.exitCode = 1;
  } else {
    log("\nNo errors.");
  }
  if (warns) log(warns + " warning(s).");
}

// ---------- commands ----------
function agentsMdFor(c, imported) {
  return imported ? imported.trim() + "\n\n" + sharedSection(c) : "# Project instructions for all agents\n\n" + sharedSection(c);
}
async function init() {
  const existing = loadCfg();
  if (existing && !flags.force) { log("Already set up here. Use 'possum-agent sync' to re-link, or 'init --force' to start over."); return; }
  const c = defaults();

  // 1. location
  let mode;
  if (flags.local) mode = "local";
  else if (flags.external) mode = "external";
  else mode = await pickOne("Where should shared skills and docs live?", [
    { key: "local", label: "Inside this project (.agents/, shared with your team through git)" },
    { key: "external", label: "External folder (one folder reused by many projects)" },
  ], 0);
  c.mode = mode;
  if (mode === "external") {
    let p = typeof flags.external === "string" ? flags.external : null;
    if (!p) p = INTERACTIVE ? (await ask(`\nExternal folder path [${DEFAULT_EXTERNAL}]: `)) || DEFAULT_EXTERNAL : DEFAULT_EXTERNAL;
    c.hub = expand(p);
  }

  // 2. agents
  const given = csv(flags.agents) || (pos.length ? pos : null);
  const opts = Object.keys(BUILTIN).map((k) => ({ key: k, label: k }));
  let agents;
  if (given && given.includes("all")) {
    agents = Object.keys(BUILTIN);
  } else if (given) {
    agents = given;
  } else {
    agents = await pickManyCheckbox("Which agents do you use?", opts, DEFAULT_AGENTS);
  }
  c.agents = agents;
  const bad = c.agents.filter((a) => !BUILTIN[a]);
  if (bad.length) throw new Error(`unknown agent(s): ${bad.join(", ")}. Supported: ${Object.keys(BUILTIN).join(", ")}`);

  // 3. link or copy
  c.linkMode = flags.copy ? "copy" : flags.link ? "link" : await pickOne("How should agent folders connect to the shared folder?", [
    { key: "link", label: "Link (symlink: always in sync, recommended)" },
    { key: "copy", label: "Copy (works everywhere, run 'possum-agent sync' after edits)" },
  ], 0);

  // 4. what to share
  c.share = csv(flags.share) || (await pickManyCheckbox("What should be shared?", [
    { key: "skills", label: "skills" }, { key: "docs", label: "docs" }, { key: "prompts", label: "prompts (commands)" },
    { key: "rules", label: "rules" }, { key: "mcp", label: "MCP server config (mcp.json)" },
  ], ["skills", "docs"]));
  const badS = c.share.filter((s) => !SHARE_ALL.includes(s));
  if (badS.length) throw new Error(`unknown share item(s): ${badS.join(", ")}. Options: ${SHARE_ALL.join(", ")}`);

  // 5. starter pack
  const packNames = ["empty", ...fs.readdirSync(PACKS)];
  const pack = flags.pack || (await pickOne("Starter content?", [
    { key: "example", label: "Example (one sample skill and docs)" },
    { key: "empty", label: "Empty" },
    { key: "webapp", label: "Web app (frontend and testing skills)" },
    { key: "api", label: "API (api-design and testing skills)" },
    { key: "data", label: "Data project (data-analysis skill)" },
  ], 0));
  if (!packNames.includes(pack)) throw new Error(`unknown pack: ${pack}. Options: ${packNames.join(", ")}`);

  // 6. layers
  c.layers = flags.layers ? true : flags["no-layers"] ? false : await yesNo(`\nAlso use a global folder (${display(GLOBAL)}) for skills shared by all projects? Project files override global ones.`, false);
  if (flags["no-backup"]) c.backup = false;
  if (flags["no-index"]) c.index = false;
  if (flags["no-gitignore"]) c.gitignore = false;

  // 7. existing content
  managed.clear();
  const found = findExisting(c);
  const inst = findInstructions();
  let selected = [], useInst = false;
  if (found.length || inst) {
    selected = await chooseImports(c, found);
    if (inst && !flags["no-migrate"]) useInst = flags.migrate ? true : await yesNo(`\nUse your existing ${inst.file} as the shared instructions file?`, true);
  }
  const policy = selected.length ? await pickPolicy(c, selected) : "keep";

  log("");
  const hub = hubPath(c);
  const hubMd = path.join(hub, "AGENTS.md");
  if (useInst && inst) {
    if (!fs.existsSync(hubMd)) act(`import ${inst.file} -> ${display(hubMd)}`, () => { fs.mkdirSync(hub, { recursive: true }); fs.writeFileSync(hubMd, agentsMdFor(c, inst.text)); });
    else say(`  kept the existing AGENTS.md in the shared folder (your ${inst.file} goes to backup)`);
  }
  ensureHub(c);
  if (pack !== "empty") {
    const pdir = path.join(PACKS, pack);
    for (const s2 of listDir(pdir)) if (c.share.includes(s2)) act(`add ${pack} starter: ${s2}`, () => copyDir(path.join(pdir, s2), path.join(hub, s2), false));
    const pkItems = packItemsInHub(c, pack);
    const pkFiles = {};
    for (const [rel, srcPath] of Object.entries(pkItems)) {
      const dest = path.join(hubPath(c), rel);
      if (fs.existsSync(dest)) pkFiles[rel] = hashPath(dest);
    }
    c.packs = c.packs || {};
    c.packs[pack] = { files: pkFiles };
  }
  if (selected.length) summarizeImport(c, importExisting(c, selected, policy));
  syncAll(c);
  log(`\nDone. Shared folder: ${display(hub)}`);
  log("Edit files there only. All agents read from it.");
  if (c.mode === "external" || c.layers) log(`Note: paths here are machine-specific. ${CONFIG} and the links were added to .gitignore; teammates run 'possum-agent init'.`);
  if (backups.length) log(`Replaced originals were moved to ${BACKUP_DIR}/${STAMP}/ ('possum-agent uninstall --restore' brings them back).`);
}
function sync() {
  const c = need();
  const bad = pos.filter((n) => !agentSpec(c, n));
  if (bad.length) throw new Error(`unknown agent(s): ${bad.join(", ")}`);
  syncAll(c, pos);
  log("Synced.");
}
function enable() {
  const c = need();
  if (!pos.length) throw new Error("usage: possum-agent enable <agent...>");
  for (const n of pos) {
    if (!agentSpec(c, n)) throw new Error(`unknown agent: ${n}`);
    if (!c.agents.includes(n)) c.agents.push(n);
  }
  syncAll(c, pos);
}
function disable() {
  const c = need();
  if (!pos.length) throw new Error("usage: possum-agent disable <agent...>");
  for (const n of pos) { if (agentSpec(c, n)) removeAgent(c, n); c.agents = c.agents.filter((a) => a !== n); }
  updateGitignore(c);
  saveCfg(c);
}
function addAgent() {
  const c = need();
  const name = pos[0];
  if (!name || !flags.dir) throw new Error("usage: possum-agent add-agent <name> --dir=.foo [--file=FOO.md] [--map=skills=skills,docs=docs]");
  const map = {};
  for (const pair of csv(flags.map) || ["skills=skills", "docs=docs"]) { const [k, v] = pair.split("="); if (SHARE_DIRS.includes(k)) map[k] = v || k; }
  c.custom[name] = { dir: flags.dir, map, file: typeof flags.file === "string" ? flags.file : null, mcp: typeof flags.mcp === "string" ? flags.mcp : null };
  if (!c.agents.includes(name)) c.agents.push(name);
  syncAll(c, [name]);
}
function add() {
  const c = need();
  const spec = pos[0];
  if (!spec) throw new Error("usage: possum-agent add <github:user/repo[#ref] | git-url | local-path>");
  const dir = sourceDir(spec, true);
  if (!dir) { say("  nothing fetched (dry run)"); return; }
  const items = sourceItems(dir);
  if (!items.length) throw new Error("that source has no skills/, docs/, prompts/ or rules/ folders");
  const added = [];
  for (const it of items) {
    if (!c.share.includes(it.kind)) { say(`  skipped ${it.kind}/${it.name} (${it.kind} is not shared; run init or edit ${CONFIG})`); continue; }
    if (copyItem(c, it, !!flags.force)) added.push(`${it.kind}/${it.name}`);
  }
  let s = c.sources.find((x) => x.spec === spec);
  if (!s) c.sources.push((s = { spec, items: [] }));
  s.items = [...new Set([...s.items, ...added])];
  syncAll(c);
  log(`Added ${added.length} item(s) from ${spec}.`);
}
function update() {
  const c = need();

  // Self-update check
  const pkgVersion = require("../package.json").version;
  const latest = npmViewVersion();
  if (latest === null) {
    say(`  ${c.yellow}WARN${c.reset}  could not check latest version (npm/network unavailable)`);
  } else {
    const cmp = versionCompare(latest, pkgVersion);
    if (cmp > 0) {
      say(`  ${c.cyan}update available${c.reset}: ${pkgVersion} → ${latest}`);
      say(`  run: npm install -g possumagent@latest`);
    } else if (cmp < 0) {
      say(`  ${c.green}ahead of registry${c.reset}: ${pkgVersion} > ${latest}`);
    } else {
      say(`  ${c.green}up to date${c.reset}: ${pkgVersion}`);
    }
  }

  if (!c.sources.length) { log("No sources yet. Add one: possum-agent add github:user/repo"); return; }
  let n = 0;
  for (const s of c.sources) {
    log(`${s.spec}:`);
    const dir = sourceDir(s.spec, true);
    if (!dir) continue;
    const items = sourceItems(dir);
    for (const it of items) {
      const key = `${it.kind}/${it.name}`;
      if (s.items.includes(key)) { if (copyItem(c, it, true)) n++; }
      else say(`  new upstream: ${key} (possum-agent install ${key})`);
    }
  }
  syncAll(c);
  log(`Updated ${n} item(s).`);
}
function install() {
  const c = need();
  if (!pos[0]) throw new Error("usage: possum-agent install <skill | kind/name>");
  const [kind, name] = splitName(pos[0]);
  const hit = findAvailable(c).find((x) => x.kind === kind && x.name === name);
  if (!hit) throw new Error(`${kind}/${name} not found in the global folder or added sources (see: possum-agent list-skills --available)`);
  copyItem(c, hit, !!flags.force);
  syncAll(c);
}
async function remove() {
  const c = need();
  if (!pos[0]) throw new Error("usage: possum-agent remove <skill | kind/name>");
  const [kind, name] = splitName(pos[0]);
  const p = path.join(hubPath(c), kind, name);
  if (!fs.existsSync(p)) throw new Error(`${kind}/${name} not found in the shared folder`);
  if (!flags.yes && !DRY && !(INTERACTIVE && (await yesNo(`Delete ${display(p)}?`, false)))) throw new Error("not removed (use --yes to confirm)");
  act(`delete ${display(p)}`, () => fs.rmSync(p, { recursive: true, force: true }));
  for (const s of c.sources) s.items = s.items.filter((i) => i !== `${kind}/${name}`);
  syncAll(c);
}
function newSkill() {
  const c = need();
  const name = pos[0];
  if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error("usage: possum-agent new-skill <name>  (lowercase letters, numbers, dashes)");
  const base = flags.global ? path.join(GLOBAL, "skills") : path.join(hubPath(c), "skills");
  const dir = path.join(base, name);
  if (fs.existsSync(dir)) throw new Error(`skill already exists: ${display(dir)}`);
  act(`create ${display(path.join(dir, "SKILL.md"))}`, () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Describe when an agent should use this skill.\n---\n\n# ${name}\n\nSteps and rules for the agent go here.\n`);
  });
  if (flags.global && !c.layers) log("Note: this project does not use the global layer. Enable it with init --layers or edit layers in " + CONFIG);
  syncAll(c);
}
function listSkills() {
  const c = need();
  const hubS = new Map();
  for (const n of listDir(path.join(hubPath(c), "skills"))) {
    const f = path.join(hubPath(c), "skills", n, "SKILL.md");
    hubS.set(n, fs.existsSync(f) ? parseSkill(fs.readFileSync(f, "utf8")).meta.description || "" : "(missing SKILL.md)");
  }
  const src = (n) => { const s = c.sources.find((x) => x.items.includes(`skills/${n}`)); return s ? `  [from ${s.spec}]` : ""; };
  log("Skills in the shared folder:");
  if (!hubS.size) log("  (none)");
  for (const [n, d] of hubS) log(`  ${n}: ${d}${src(n)}`);
  if (c.layers) {
    log("\nGlobal skills:");
    for (const n of listDir(path.join(GLOBAL, "skills"))) log(`  ${n}${hubS.has(n) ? "  (overridden by project)" : ""}`);
  }
  if (flags.available) {
    log("\nAvailable to install:");
    const av = findAvailable(c).filter((x) => !fs.existsSync(path.join(hubPath(c), x.kind, x.name)));
    if (!av.length) log("  (nothing)");
    for (const x of av) log(`  ${x.kind}/${x.name}  [${x.from}]`);
  }
}
function list() {
  const c = loadCfg() || defaults();
  log("Agents (* = enabled here):");
  for (const n of allAgentNames(c)) log(`  ${c.agents.includes(n) ? "*" : " "} ${n}${c.custom[n] ? " (custom)" : ""}`);
  if (loadCfg()) {
    log(`\nShared folder: ${display(hubPath(c))} (${c.mode})`);
    log(`Connection: ${c.linkMode}${c.layers ? ", global layer on" : ""}`);
    log(`Shared: ${c.share.join(", ")}`);
    if (c.sources.length) log(`Sources: ${c.sources.map((s) => s.spec).join(", ")}`);
  }
  log(`\nStarter packs: empty, ${fs.readdirSync(PACKS).join(", ")}`);
}
async function migrate() {
  const c = need();
  const found = findExisting(c);
  if (!found.length) { log("Nothing to copy. No loose skills, docs, prompts or rules found."); return; }
  if (!INTERACTIVE && !flags.yes && !flags.migrate) { log("Found existing content. Run interactively, or add --yes (add --include-root for your own project-level folders)."); return; }
  const selected = await chooseImports(c, found);
  if (!selected.length) { log("Nothing selected."); return; }
  const policy = await pickPolicy(c, selected);
  summarizeImport(c, importExisting(c, selected, policy));
  syncAll(c);
}
async function importCmd() {
  const c = need();
  const given = pos[0];
  if (!given) throw new Error("usage: possum-agent import <folder> [--as=skills|docs|prompts|rules] [--move] [--on-conflict=keep|rename|overwrite]");
  const src = expand(given);
  if (!fs.existsSync(src)) throw new Error(`not found: ${given}`);
  const alias = { commands: "prompts" };
  const base = path.basename(src);
  let kind = flags.as || alias[base] || (SHARE_DIRS.includes(base) ? base : null);
  let entries, dir;
  if (fs.statSync(src).isFile()) {
    if (!kind) throw new Error("for a single file, say where it goes: --as=docs (or skills, prompts, rules)");
    dir = path.dirname(src); entries = [base];
  } else if (!flags.as && fs.existsSync(path.join(src, "SKILL.md"))) {
    kind = "skills"; dir = path.dirname(src); entries = [base];
  } else {
    if (!kind) throw new Error(`cannot tell what ${given} holds. Add --as=skills|docs|prompts|rules`);
    dir = src; entries = listDir(src);
  }
  if (!SHARE_DIRS.includes(kind)) throw new Error(`--as must be one of: ${SHARE_DIRS.join(", ")}`);
  if (!entries.length) { log("Nothing to copy: the folder is empty."); return; }
  if (!c.share.includes(kind)) { c.share.push(kind); say(`  now sharing ${kind}`); }
  const policy = await pickPolicy(c, [{ agent: "import", share: kind, dir, entries }]);
  const r = importExisting(c, [{ agent: "import", share: kind, dir, entries }], policy);
  if (flags.move) for (const e of entries) act(`remove original ${display(path.join(dir, e))}`, () => fs.rmSync(path.join(dir, e), { recursive: true, force: true }));
  summarizeImport(c, r);
  syncAll(c);
}
function doctor() {
  const c = loadCfg();
  let bad = 0, warns = 0, fixable = 0;
  const ok = (m) => log(`  ${c.green}ok${c.reset}   ${m}`);
  const fix = (m) => { bad++; log(`  ${c.yellow}FIX${c.reset}  ${m}`); };
  const warn = (m) => { warns++; log(`  ${c.yellow}WARN${c.reset}   ${m}`); };
  const fixableWarn = (m) => { fixable++; warns++; log(`  ${c.yellow}WARN${c.reset}   ${m}`); };
  if (!c) { log("  FIX  not set up here. Run: possum-agent init"); process.exitCode = 1; return; }
  const hub = hubPath(c);
  fs.existsSync(hub) ? ok(`shared folder ${display(hub)}`) : fix(`shared folder missing: ${display(hub)}`);
  fs.existsSync(path.join(hub, "AGENTS.md")) ? ok("AGENTS.md") : fix("AGENTS.md missing in the shared folder");
  for (const s of SHARE_DIRS.filter((x) => c.share.includes(x))) fs.existsSync(path.join(hub, s)) ? ok(`${s}/ exists`) : fix(`${s}/ missing`);
  if (c.layers) fs.existsSync(GLOBAL) ? ok(`global folder ${display(GLOBAL)}`) : fix(`global folder missing: ${display(GLOBAL)}`);
  for (const n of listDir(path.join(hub, "skills"))) {
    const f = path.join(hub, "skills", n, "SKILL.md");
    if (!fs.existsSync(f)) { fix(`skills/${n} has no SKILL.md`); continue; }
    const { meta } = parseSkill(fs.readFileSync(f, "utf8"));
    if (!meta.name || !meta.description) fix(`skills/${n}/SKILL.md needs name and description in its header`);
    else if (meta.name !== n) fix(`skills/${n}: header name "${meta.name}" differs from folder name`);
  }
  const words = (t) => t.split(/\s+/).filter(Boolean).length;
  const mdPath = path.join(hub, "AGENTS.md");
  if (fs.existsSync(mdPath)) {
    const t = fs.readFileSync(mdPath, "utf8");
    const noIdx = t.replace(idxRe(), "");
    const idxTok = Math.ceil((t.length - noIdx.length) / 4);
    if (words(noIdx) > 500) warn(`AGENTS.md is ${words(noIdx)} words (about ${Math.ceil(noIdx.length / 4)} tokens, loaded every session). Aim for under 500: keep rules here, move detail into skills or docs.`);
    if (idxTok > 2000) warn(`the skill/doc index is about ${idxTok} tokens, loaded every session. Shorten descriptions or share fewer skills per project.`);
    // Index consistency: if indexing is enabled but the index block is missing
    if (c.index !== false && !idxRe().test(t)) {
      fixableWarn(`indexing is enabled but the index block is missing from AGENTS.md`);
    }
  } else if (c.index !== false) {
    warn(`indexing is enabled but AGENTS.md is missing`);
  }
  for (const n of listDir(path.join(hub, "skills"))) {
    const f = path.join(hub, "skills", n, "SKILL.md");
    if (!fs.existsSync(f)) continue;
    const t = fs.readFileSync(f, "utf8");
    const w = words(t);
    if (w > 1500) warn(`skills/${n} is ${w} words. Split it, or move reference text into docs/.`);
    const d = parseSkill(t).meta.description || "";
    if (d.length > 200) warn(`skills/${n} description is ${d.length} characters and is copied into the index every session. Keep it to one line.`);
  }
  for (const f of walkFiles(path.join(hub, "docs")).filter((x) => /\.(md|mdx|txt)$/i.test(x))) {
    const w = words(fs.readFileSync(f, "utf8"));
    if (w > 3000) warn(`docs/${path.relative(path.join(hub, "docs"), f).split(path.sep).join("/")} is ${w} words. Consider splitting it so agents read only the part they need.`);
  }
  for (const a of c.agents) {
    const spec = agentSpec(c, a);
    if (!spec) { fix(`unknown agent in config: ${a}`); continue; }
    const check = (p) => {
      const st = lstat(p);
      if (!st) return fix(`${a}: ${rel(p)} is missing`);
      if (st.isSymbolicLink() && !fs.existsSync(p)) return fix(`${a}: ${rel(p)} is a broken link`);
      if (st.isSymbolicLink()) {
        const target = fs.readlinkSync(p);
        const resolved = path.resolve(path.dirname(p), target);
        const srcDir = path.join(root, spec.dir, spec.map && spec.map.skills ? spec.map.skills : "skills");
        // For folder links, verify the link points into the shared folder
        if (!resolved.startsWith(hub + path.sep) && resolved !== hub) {
          fix(`${a}: ${rel(p)} points outside the shared folder`);
        }
      }
      if (!st.isSymbolicLink() && !managed.has(rel(p)) && !fs.existsSync(path.join(p, MARK))) return fix(`${a}: ${rel(p)} is a real file/folder not managed by possum-agent`);
      ok(`${a}: ${rel(p)}`);
    };
    for (const s of SHARE_DIRS) if (c.share.includes(s) && spec.map && spec.map[s]) check(path.join(root, spec.dir, spec.map[s]));
    if (spec.file) check(path.join(root, spec.file));
    if (spec.mcp && c.share.includes("mcp")) check(path.join(root, spec.mcp));
    if (spec.convert === "copilot") check(path.join(root, ".github", "copilot-instructions.md"));
  }
  // Pack ownership integrity
  const packs = c.packs || {};
  const available = packAvailable();
  for (const [name, info] of Object.entries(packs)) {
    const files = info && info.files ? info.files : {};
    if (!available.includes(name)) {
      warn(`pack "${name}" is tracked but no longer available in templates/packs/`);
    }
    for (const [relPath, expectedHash] of Object.entries(files)) {
      const full = path.join(hub, relPath);
      const st = lstat(full);
      if (!st) {
        bad++;
        log(`  ERROR  pack "${name}": tracked file ${relPath} is missing`);
      } else if (st.isFile() || st.isSymbolicLink()) {
        try {
          const actualHash = hashPath(full);
          if (actualHash !== expectedHash) {
            warns++;
            log(`  WARN   pack "${name}": tracked file ${relPath} was modified`);
          }
        } catch {
          warns++;
          log(`  WARN   pack "${name}": tracked file ${relPath} is unreadable`);
        }
      }
    }
  }
  // Backup manifest integrity
  const bdir = path.join(root, BACKUP_DIR);
  if (fs.existsSync(bdir)) {
    const stamps = fs.readdirSync(bdir).filter((n) => !n.startsWith("."));
    for (const stamp of stamps) {
      const mf = path.join(bdir, stamp, "manifest.json");
      if (!fs.existsSync(mf)) {
        const hasData = fs.readdirSync(path.join(bdir, stamp)).length > 0;
        if (hasData) {
          bad++;
          log(`  ERROR  backup manifest missing in ${BACKUP_DIR}/${stamp}/`);
        }
        continue;
      }
      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(mf, "utf8"));
      } catch {
        bad++;
        log(`  ERROR  backup manifest in ${BACKUP_DIR}/${stamp}/ is not valid JSON`);
        continue;
      }
      const items = manifest.items || [];
      for (const item of items) {
        const from = path.join(bdir, stamp, item);
        if (!fs.existsSync(from)) {
          warns++;
          log(`  WARN   backup ${BACKUP_DIR}/${stamp}/${item} referenced in manifest but file is missing`);
        }
      }
    }
  }
  if (c.sources.length) { try { git(["--version"]); ok("git available"); } catch { fix("git is not installed (needed for remote sources)"); } }
  const head = bad ? "\n" + bad + " problem(s)." + (flags.fix ? " Fixing by re-syncing..." : " Run 'possum-agent doctor --fix' or 'possum-agent sync'.") : "\nNo problems.";
  log(head + (warns ? " " + warns + " warning(s) about token size (run 'possum-agent stats')." : ""));
  if ((bad || fixable) && flags.fix) { syncAll(c); } else if (bad) process.exitCode = 1;
}
function stats() {
  const c = need();
  const hub = hubPath(c);
  const tok = (n) => Math.ceil(n / 4);
  const fmt = (n) => "~" + n.toLocaleString("en-US");
  const fsize = (p) => { const st = fs.statSync(p); return st.isFile() ? st.size : walkFiles(p).reduce((n, f) => n + fs.statSync(f).size, 0); };
  let always = 0, idx = 0;
  const md = path.join(hub, "AGENTS.md");
  if (fs.existsSync(md)) {
    const t = fs.readFileSync(md, "utf8");
    always = tok(t.length);
    const m = t.match(idxRe());
    idx = m ? tok(m[0].length) : 0;
  }
  const rows = [];
  for (const k of SHARE_DIRS.filter((x) => c.share.includes(x))) {
    const seen = new Map();
    for (const src of layerSrcs(c, k)) for (const n of listDir(src)) seen.set(n, path.join(src, n));
    for (const [n, p] of seen) rows.push({ name: `${k}/${n}`, tokens: tok(fsize(p)) });
  }
  rows.sort((a, b) => b.tokens - a.tokens);
  const onDemand = rows.reduce((n, r) => n + r.tokens, 0);
  const top = Math.max(1, parseInt(flags.top, 10) || 10);
  log("Loaded in every session:");
  log(`  AGENTS.md  ${fmt(always)} tokens${idx ? ` (index ${fmt(idx)})` : c.index === false ? " (index is off)" : ""}`);
  log("\nOn demand (read only when a task needs it), largest first:");
  if (!rows.length) log("  (nothing yet)");
  for (const r of rows.slice(0, top)) log(`  ${r.name.padEnd(32)} ${fmt(r.tokens)} tokens`);
  if (rows.length > top) log(`  ... and ${rows.length - top} more (use --top=${rows.length})`);
  log(`\nTotals: always ${fmt(always)}, on demand ${fmt(onDemand)}, if everything were loaded ${fmt(always + onDemand)}`);
  if (always && onDemand) log(`The index lets agents skip most of that. Loading everything up front would cost ${fmt(onDemand)} extra tokens per session.`);
  const big = rows.filter((r) => r.tokens > 1500);
  if (big.length) { log("\nWorth trimming or splitting (over 1,500 tokens):"); big.slice(0, 5).forEach((r) => log(`  ${r.name} (${fmt(r.tokens)})`)); }
  if (c.index === false) log("\nTip: the index is off. Turn it on with: possum-agent index on");
  if (always > 700) log("\nTip: AGENTS.md is loaded every session. Keep it to rules and pointers.");
}
function indexCmd() {
  const c = need();
  const v = pos[0];
  if (!["on", "off"].includes(v)) throw new Error("usage: possum-agent index on|off");
  c.index = v === "on";
  syncAll(c);
  log(`Index ${v}.`);
}
function publish() {
  const c = need();
  const hub = hubPath(c);
  const inProject = !path.relative(root, hub).startsWith("..");
  if (inProject && fs.existsSync(path.join(root, ".git")) && !flags.force)
    throw new Error("the shared folder is inside your project repo; commit it with your project. Use --force to give it its own repo anyway.");
  const g = (...a) => { say(`  ${DRY ? "[dry-run] " : ""}git ${a.join(" ")}`); if (!DRY) return git(a, hub); return ""; };
  if (!fs.existsSync(path.join(hub, ".git"))) g("init", "-q");
  g("add", "-A");
  if (DRY || git(["status", "--porcelain"], hub).trim()) g("commit", "-q", "-m", typeof flags.message === "string" ? flags.message : "Update shared agent resources");
  else say("  nothing new to commit");
  if (typeof flags.remote === "string") {
    const has = !DRY && git(["remote"], hub).split("\n").includes("origin");
    g("remote", has ? "set-url" : "add", "origin", flags.remote);
  }
  if (DRY || git(["remote"], hub).includes("origin")) g("push", "-u", "origin", "HEAD");
  else log("Committed locally. Add a remote to push: possum-agent publish --remote=<git-url>");
}
async function uninstall() {
  const c = need();
  for (const n of c.agents) if (agentSpec(c, n)) removeAgent(c, n);
  removeIfOurs(path.join(root, "AGENTS.md"));
  updateGitignore(c, true);
  if (flags.restore) {
    const bdir = path.join(root, BACKUP_DIR);
    for (const stamp of fs.existsSync(bdir) ? fs.readdirSync(bdir).sort().reverse() : []) {
      const mf = path.join(bdir, stamp, "manifest.json");
      if (!fs.existsSync(mf)) continue;
      for (const item of JSON.parse(fs.readFileSync(mf, "utf8")).items) {
        const from = path.join(bdir, stamp, item), to = path.join(root, item);
        if (fs.existsSync(from) && !lstat(to)) act(`restore ${item}`, () => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); });
      }
    }
  }
  act(`delete ${CONFIG}`, () => fs.rmSync(path.join(root, CONFIG), { force: true }));
  log(`\nUninstalled. Your shared folder was kept: ${display(hubPath(c))}`);
  if (fs.existsSync(path.join(root, BACKUP_DIR)) && !flags.restore) log(`Backups remain in ${BACKUP_DIR}/ (use 'uninstall --restore' to put originals back).`);
}
async function watch() {
  const c = need();
  syncAll(c);
  const dirs = [hubPath(c), ...(c.layers ? [GLOBAL] : [])].filter((d) => fs.existsSync(d));
  let t;
  const trigger = (_e, f) => {
    if (f && (f.startsWith("cache") || f.includes(".git"))) return;
    clearTimeout(t);
    t = setTimeout(() => {
      try { const cc = need(); QUIET = true; syncAll(cc); QUIET = false; log(`[${new Date().toLocaleTimeString()}] synced`); }
      catch (e) { QUIET = false; log("sync failed: " + e.message); }
    }, 300);
  };
  for (const d of dirs) {
    try { fs.watch(d, { recursive: true }, trigger); }
    catch { for (const s of [d, ...listDir(d).map((n) => path.join(d, n))]) try { if (fs.statSync(s).isDirectory()) fs.watch(s, trigger); } catch {} }
  }
  log(`Watching ${dirs.map(display).join(", ")}. Press Ctrl+C to stop.`);
  await new Promise(() => {});
}
function taskCmd() {
  const sub = pos[0] || "help";
  const c = loadCfg();
  if (sub === "new") {
    if (!pos[1]) throw new Error('usage: possumagent task new "<goal>" [--steps="a;b;c"]');
    const t = tasks.newTask(root, pos[1], flags.steps, DRY);
    if (!DRY) log(`Task ${t.id} active: ${t.goal} (${t.steps.length} step${t.steps.length === 1 ? "" : "s"})`);
    else log(`[dry-run] would create task: ${pos[1]}`);
  } else if (sub === "status") {
    log(tasks.taskStatus(root));
    if (!DRY) { const cur = tasks.getCurrent(root); if (cur.ok) tasks.incrementUsage(root, cur.task); }
  } else if (sub === "next") {
    const cur = tasks.getCurrent(root);
    if (!cur.ok) {
      if (cur.error === "corrupt-task" || cur.error === "corrupt-current") {
        throw new Error(`task ledger is corrupted (${cur.error}). Fix or remove the corrupted file before continuing.`);
      }
      throw new Error("no active task");
    }
    const task = cur.task;
    if (task.status !== "active") throw new Error("No active task. Call task_plan first.");
    const doing = task.steps.find(s => s.status === "doing");
    if (doing) {
      if (!DRY) tasks.incrementUsage(root, task);
      let out = `Resumed from ${doing.agent || "?"}. Check git diff first.\nStep ${doing.n}/${task.steps.length}: ${doing.title}`;
      const ctx = tasks.contextLines(task);
      if (ctx) out += `\n${ctx}`;
      log(out);
    } else {
      const step = tasks.nextStep(root, flags.agent, DRY);
      if (!DRY) {
        const cur2 = tasks.getCurrent(root);
        if (cur2.ok) tasks.incrementUsage(root, cur2.task);
        let out = `Step ${step.n}: ${step.title} (agent: ${step.agent || "-"})`;
        const ctx = tasks.contextLines(cur2.task);
        if (ctx) out += `\n${ctx}`;
        log(out);
      }
    }
  } else if (sub === "done") {
    const cur = tasks.getCurrent(root);
    let finishedStepN = null;
    if (cur.ok) {
      const doing = cur.task.steps.find(s => s.status === "doing");
      if (doing) finishedStepN = doing.n;
    }
    const next = tasks.doneStep(root, flags.note, flags.agent, DRY);
    if (!DRY) { const cur2 = tasks.getCurrent(root); if (cur2.ok) tasks.incrementUsage(root, cur2.task);
      if (!next) log("Task complete.");
      else log(`Step ${finishedStepN} done. Next: Step ${next.n}: ${next.title}`);
    }
  } else if (sub === "report") {
    log(tasks.taskReport(root, !!flags.full));
    if (!DRY) { const cur = tasks.getCurrent(root); if (cur.ok) tasks.incrementUsage(root, cur.task); }
  } else if (sub === "resume") {
    log(tasks.taskResume(root, flags.to));
    if (!DRY) { const cur = tasks.getCurrent(root); if (cur.ok) tasks.incrementUsage(root, cur.task); }
  } else if (sub === "list") {
    log(tasks.taskList(root));
  } else if (sub === "close") {
    tasks.taskClose(root, DRY);
    if (!DRY) log("Task closed (status: done).");
  } else if (sub === "abandon") {
    tasks.taskAbandon(root, DRY);
    if (!DRY) log("Task abandoned.");
  } else if (sub === "stats") {
    log(tasks.taskStats(root));
  } else if (sub === "setup") {
    const r = tasks.taskSetup(root, DRY, !!flags["print-only"]);
    if (flags["print-only"]) log("[print-only] nothing written");
    else if (!r.agentsMdChanged && !r.mcpChanged) log("Setup already applied (idempotent).");
    else {
      if (r.agentsMdChanged) log("Added task ledger block to AGENTS.md");
      if (r.mcpChanged) log("Added possumagent MCP server entry to .agents/mcp.json and project config");
    }
  } else {
    throw new Error(`unknown task command: ${sub}. Use: new, status, next, done, report, resume, list, close, abandon, stats, setup`);
  }
}

const { buildCodeIndex, loadIndex, getKeywords, glossaryAdd, glossaryRemove, glossaryList, resolveGlossary } = require("./index.js");
const { findContext } = require("./find.js");

function indexCmd() {
  const c = need();
  const v = pos[0];
  if (v === "on" || v === "off") {
    c.index = v === "on";
    syncAll(c);
    log(`Index ${v}.`);
  } else if (v === "rebuild" || flags.rebuild || flags.stats) {
    buildCodeIndex(root, { rebuild: v === "rebuild" || !!flags.rebuild, stats: !!flags.stats });
  } else if (v && !["on", "off", "rebuild"].includes(v)) {
    throw new Error("usage: possumagent index on|off|rebuild [--stats]");
  } else {
    throw new Error("usage: possumagent index on|off|rebuild [--stats]");
  }
}

function findCmd() {
  if (!pos[0]) throw new Error('usage: possumagent find "<query>" [--top=8] [--ranges=3] [--json] [--include-tests]');
  const query = pos[0];
  const options = {
    top: parseInt(flags.top, 10) || 8,
    ranges: parseInt(flags.ranges, 10) || 3,
    json: !!flags.json,
    includeTests: !!flags["include-tests"],
  };
  const result = findContext(root, query, options);
  if (options.json) {
    log(JSON.stringify(result, null, 2));
  } else {
    log(result);
  }
}

function keywordsCmd() {
  const top = parseInt(flags.top, 10) || 40;
  const keywords = getKeywords(root, top);
  if (!keywords.length) {
    log("No keywords found. Run: possumagent index --rebuild");
    return;
  }
  for (const k of keywords) {
    log(`  ${k.term.padEnd(30)} idf=${k.idf.toFixed(2)}  files=${k.files}`);
  }
}

function glossaryCmd() {
  const sub = pos[0] || "list";
  if (sub === "add") {
    if (!pos[1] || pos.length < 3) throw new Error("usage: possumagent glossary add <term> <alias...>");
    const term = pos[1];
    const aliases = pos.slice(2);
    glossaryAdd(root, term, aliases);
    log(`Added aliases for "${term}": ${aliases.join(", ")}`);
  } else if (sub === "remove") {
    if (!pos[1]) throw new Error("usage: possumagent glossary remove <term>");
    glossaryRemove(root, pos[1]);
    log(`Removed term "${pos[1]}" and its aliases.`);
  } else if (sub === "list") {
    const glossary = glossaryList(root);
    if (!Object.keys(glossary).length) {
      log("(empty)");
      return;
    }
    for (const [term, aliases] of Object.entries(glossary)) {
      log(`  ${term}: ${aliases.join(", ")}`);
    }
  } else {
    throw new Error(`unknown glossary command: ${sub}. Use: add, remove, list`);
  }
}

function mcpCmd() {
  const { spawn } = require("child_process");
  const mcpPath = path.resolve(__dirname, "mcp.js");
  const args = [mcpPath];
  if (flags.cwd) args.push("--cwd=" + flags.cwd);
  const proc = spawn("node", args, { stdio: "inherit", cwd: root });
  proc.on("exit", (code) => { process.exitCode = code || 0; });
}

function help() {
  log(`${c.bold}possum-agent${c.reset}: one shared folder for all AI agents
  ${c.cyan}init${c.reset} [agents...]        ask: location, agents, link/copy, what to share, starter pack, layers
  ${c.cyan}sync${c.reset} [agents...]        re-link everything using the saved choices
  ${c.cyan}enable${c.reset} <agent...>       turn on agents      ${c.cyan}disable${c.reset} <agent...>   turn them off
  ${c.cyan}add-agent${c.reset} <name> --dir=.foo [--file=FOO.md] [--map=skills=skills,docs=docs]
  ${c.cyan}migrate${c.reset}                 copy existing skills/docs from agent folders into the shared folder
  ${c.cyan}import${c.reset} <folder> [--as=skills|docs|prompts|rules] [--move]   copy any folder you point at
  ${c.cyan}watch${c.reset}                   re-sync automatically when files change
  ${c.cyan}doctor${c.reset} [--fix]          find broken links, bad skills and oversized files
  ${c.cyan}stats${c.reset} [--top=N]         estimate token cost of AGENTS.md, skills and docs
  ${c.cyan}index${c.reset} on|off|rebuild [--stats]  skill/doc index in AGENTS.md (on/off) or code index (rebuild/stats)
  ${c.cyan}uninstall${c.reset} [--restore]   remove links, keep shared files

${c.bold}Code search${c.reset}
  ${c.cyan}find${c.reset} "<query>" [--top=8] [--ranges=3] [--json] [--include-tests]  find relevant files for a task
  ${c.cyan}keywords${c.reset} [--top=40]     show project-specific vocabulary (high IDF terms)
  ${c.cyan}glossary${c.reset} add|remove|list  manage term aliases for find

${c.bold}Content${c.reset}
  ${c.cyan}new-skill${c.reset} <name> [--global]    ${c.cyan}list-skills${c.reset} [--available]
  ${c.cyan}install${c.reset} <skill|kind/name>      ${c.cyan}remove${c.reset} <skill|kind/name> [--yes]
  ${c.cyan}validate${c.reset}                       validate skill files (SKILL.md front matter and body)
  ${c.cyan}add${c.reset} <github:user/repo\|url\|path>   ${c.cyan}update${c.reset}   ${c.cyan}publish${c.reset} [--remote=URL]

${c.bold}Pack${c.reset}
  ${c.cyan}pack list${c.reset}               list available and installed starter packs
  ${c.cyan}pack add${c.reset} <name>         install a starter pack into the current project
  ${c.cyan}pack remove${c.reset} <name>      remove an installed starter pack [--yes]

${c.bold}Task ledger${c.reset}
  ${c.cyan}task new${c.reset} "<goal>" [--steps="a;b;c"]    create and activate a task
  ${c.cyan}task status${c.reset}                            compact status of the active task
  ${c.cyan}task next${c.reset}                              mark next todo step as doing, print it
  ${c.cyan}task done${c.reset} [--note="..."] [--agent=NAME]  finish current step, print next one
  ${c.cyan}task report${c.reset} [--full]                   human-readable report of the active task
  ${c.cyan}task resume${c.reset} [--to=claude\|codex\|cursor\|gemini]  print a handoff prompt for another agent
  ${c.cyan}task list${c.reset}                              list all tasks
  ${c.cyan}task close${c.reset}                             mark active task as done
  ${c.cyan}task abandon${c.reset}                           mark active task as abandoned
  ${c.cyan}task stats${c.reset}                             token estimates for the active task
  ${c.cyan}task setup${c.reset}                             add AGENTS.md block and MCP server entry

${c.bold}MCP server${c.reset}
  ${c.cyan}mcp${c.reset}                                    start the MCP server on stdin/stdout

${c.bold}Init options${c.reset} (skip questions)
  ${c.cyan}--local${c.reset} | ${c.cyan}--external[=PATH]${c.reset}   ${c.cyan}--agents=claude,cursor${c.reset}   ${c.cyan}--link${c.reset} | ${c.cyan}--copy${c.reset}
  ${c.cyan}--share=skills,docs,prompts,rules,mcp${c.reset}   ${c.cyan}--pack=example\|empty\|webapp\|api\|data${c.reset}
  ${c.cyan}--layers${c.reset} | ${c.cyan}--no-layers${c.reset}   ${c.cyan}--migrate${c.reset} | ${c.cyan}--no-migrate${c.reset} | ${c.cyan}--include-root${c.reset} | ${c.cyan}--on-conflict=keep\|rename\|overwrite${c.reset}   ${c.cyan}--no-backup${c.reset}   ${c.cyan}--no-gitignore${c.reset}   ${c.cyan}--no-index${c.reset}   ${c.cyan}--yes${c.reset}
Any command: ${c.cyan}--dry-run${c.reset} (show changes without making them)

Agents: ${Object.keys(BUILTIN).join(", ")}`);
}

const COMMANDS = {
  init, sync, stats, index: indexCmd, enable, disable, "add-agent": addAgent, add, update, install, remove,
  "new-skill": newSkill, "list-skills": listSkills, list, migrate, import: importCmd, doctor, publish, uninstall, watch, help, pack: packCmd, validate, task: taskCmd, mcp: mcpCmd, find: findCmd, keywords: keywordsCmd, glossary: glossaryCmd,
};
(async () => {
  try { await (COMMANDS[cmd] || help)(); }
  catch (e) { console.error(c.red + "Error: " + c.reset + e.message); process.exitCode = 1; }
  finally { if (rl) rl.close(); }
})();

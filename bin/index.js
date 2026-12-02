"use strict";

const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const INDEX_FILE = ".possum-agent-index.json";
const GLOSSARY_FILE = ".possum-agent-glossary.json";
const MAX_FILE_SIZE = 500 * 1024;
const MAX_TERMS_PER_FILE = 200;
const MAX_LINES_PER_TERM = 20;
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", "coverage",
  "vendor", "__pycache__", ".venv", "target"
]);
const LOCKFILE_NAMES = new Set([
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock",
  "composer.lock", "go.sum", "poetry.lock", "Pipfile.lock",
  "requirements.txt", "Gemfile.lock", "mix.lock"
]);
const MINIFIED_NAMES = new Set([".min.js", ".min.css", ".map"]);
const SECRET_PATTERNS = [
  /\.env/, /\.pem$/, /\.key$/, /id_rsa/, /\.p12$/, /credentials/
];

const LANG_SYMBOLS = {
  js: [
    /^\s*(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm,
    /^\s*(?:export\s+)?class\s+(\w+)/gm,
    /^\s*(?:export\s+)?interface\s+(\w+)/gm,
    /^\s*(?:export\s+)?type\s+(\w+)/gm,
    /^\s*(?:export\s+)?enum\s+(\w+)/gm,
    /^\s*(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s+)?\(/gm,
    /^\s*(?:export\s+)?const\s+(\w+)\s*=\s*\(/gm,
  ],
  ts: [
    /^\s*(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm,
    /^\s*(?:export\s+)?class\s+(\w+)/gm,
    /^\s*(?:export\s+)?interface\s+(\w+)/gm,
    /^\s*(?:export\s+)?type\s+(\w+)/gm,
    /^\s*(?:export\s+)?enum\s+(\w+)/gm,
    /^\s*(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s+)?\(/gm,
    /^\s*(?:export\s+)?const\s+(\w+)\s*=\s*\(/gm,
  ],
  py: [
    /^\s*def\s+(\w+)/gm,
    /^\s*class\s+(\w+)/gm,
  ],
  go: [
    /^\s*func\s+(?:\(\w+\s+\w+\)\s+)?(\w+)/gm,
    /^\s*type\s+(\w+)\s+(?:struct|interface)/gm,
  ],
  rs: [
    /^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/gm,
    /^\s*(?:pub\s+)?struct\s+(\w+)/gm,
    /^\s*(?:pub\s+)?enum\s+(\w+)/gm,
    /^\s*(?:pub\s+)?trait\s+(\w+)/gm,
    /^\s*impl\s+(?:<\w+>\s+)?(?:\w+\s+for\s+)?(\w+)/gm,
  ],
  java: [
    /^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?\w+\s+(\w+)\s*\(/gm,
    /^\s*(?:public|private|protected)?\s*(?:abstract\s+)?class\s+(\w+)/gm,
    /^\s*(?:public|private|protected)?\s*interface\s+(\w+)/gm,
    /^\s*enum\s+(\w+)/gm,
  ],
  kt: [
    /^\s*(?:fun\s+(\w+))/gm,
    /^\s*(?:class\s+(\w+))/gm,
    /^\s*(?:interface\s+(\w+))/gm,
    /^\s*(?:enum\s+class\s+(\w+))/gm,
  ],
  cs: [
    /^\s*(?:public|private|protected|internal)?\s*(?:static\s+)?(?:async\s+)?\w+\s+(\w+)\s*\(/gm,
    /^\s*(?:public|private|protected|internal)?\s*(?:abstract\s+)?class\s+(\w+)/gm,
    /^\s*(?:public|private|protected|internal)?\s*interface\s+(\w+)/gm,
    /^\s*enum\s+(\w+)/gm,
  ],
  rb: [
    /^\s*def\s+(\w+)/gm,
    /^\s*class\s+(\w+)/gm,
    /^\s*module\s+(\w+)/gm,
  ],
  php: [
    /^\s*function\s+(\w+)/gm,
    /^\s*class\s+(\w+)/gm,
  ],
  md: [
    /^#{1,6}\s+(.+)$/gm,
  ],
};

const EXT_TO_LANG = {
  ".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js",
  ".ts": "ts", ".tsx": "ts", ".mts": "ts", ".cts": "ts",
  ".py": "py",
  ".go": "go",
  ".rs": "rs",
  ".java": "java",
  ".kt": "kt", ".kts": "kt",
  ".cs": "cs",
  ".rb": "rb",
  ".php": "php", ".phtml": "php",
  ".md": "md", ".mdx": "md", ".markdown": "md",
};

const GENERIC_STOPLIST = new Set([
  "get", "set", "data", "index", "page", "view", "util", "utils", "helper",
  "handler", "type", "types", "test", "tests", "spec", "src", "app", "lib",
  "component", "components", "config", "common", "base", "main", "init",
  "default", "new", "add", "update", "create", "delete", "list", "item",
  "items", "value", "name", "id"
]);

const ENGLISH_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
  "he", "in", "is", "it", "its", "of", "on", "that", "the", "to", "was",
  "were", "will", "with", "or", "but", "not", "this", "these", "those",
  "their", "they", "them", "then", "than", "so", "if", "when", "where",
  "why", "how", "what", "which", "who", "whom", "can", "could", "should",
  "would", "may", "might", "must", "shall", "do", "does", "did", "done",
  "have", "has", "had", "having", "been", "being", "am", "is", "are",
  "was", "were", "be", "been", "being"
]);

function stem(token) {
  if (token.length <= 3) return token;
  const irregular = {
    "products": "product", "categories": "category", "addresses": "address",
    "children": "child", "people": "person", "men": "man", "women": "woman",
    "feet": "foot", "teeth": "tooth", "geese": "goose", "mice": "mouse",
    "oxen": "ox", "criteria": "criterion", "phenomena": "phenomenon",
    "analyses": "analysis", "bases": "basis", "crises": "crisis",
    "diagnoses": "diagnosis", "theses": "thesis", "vertices": "vertex",
    "indices": "index", "matrices": "matrix", "appendices": "appendix",
    "formulae": "formula", "antennae": "antenna", "alumni": "alumnus",
    "fungi": "fungus", "nuclei": "nucleus", "radii": "radius",
    "stimuli": "stimulus", "syllabi": "syllabus", "theses": "thesis",
    "vitae": "vita", "cacti": "cactus", "foci": "focus", "fungi": "fungus",
    "genii": "genius", "hippopotami": "hippopotamus", "octopi": "octopus",
    "radii": "radius", "referenda": "referendum", "stadia": "stadium",
    "strata": "stratum", "vitae": "vita"
  };
  if (irregular[token]) return irregular[token];
  if (token.endsWith("ies") && token.length > 4) {
    return token.slice(0, -3) + "y";
  }
  if (token.endsWith("es") && token.length > 3) {
    const before = token.slice(0, -2);
    if (before.endsWith("s") || before.endsWith("x") || before.endsWith("z") ||
        before.endsWith("ch") || before.endsWith("sh")) {
      return before;
    }
  }
  if (token.endsWith("s") && token.length > 3) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenize(text, isPath = false) {
  const tokens = new Set();
  const parts = text.split(/[^A-Za-z0-9]+/);
  for (const part of parts) {
    if (!part) continue;
    const subTokens = part.split(/(?=[A-Z])/).filter(Boolean);
    for (const st of subTokens) {
      const lower = st.toLowerCase();
      if (lower.length >= 3 || isPath) {
        tokens.add(lower);
        tokens.add(stem(lower));
      }
    }
    const lowerPart = part.toLowerCase();
    if (lowerPart.length >= 3 || isPath) {
      tokens.add(lowerPart);
      tokens.add(stem(lowerPart));
    }
  }
  return [...tokens];
}

function isBinaryFile(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(8192);
    const bytesRead = fs.readSync(fd, buffer, 0, 8192, 0);
    fs.closeSync(fd);
    for (let i = 0; i < bytesRead; i++) {
      if (buffer[i] === 0) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function isMinified(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  if (MINIFIED_NAMES.has(ext)) return true;
  if (content.length > 10000) {
    const lines = content.split("\n");
    let longLines = 0;
    for (const line of lines) {
      if (line.length > 500) longLines++;
    }
    if (longLines / lines.length > 0.1) return true;
  }
  return false;
}

function isSecretFile(filePath) {
  const base = path.basename(filePath).toLowerCase();
  for (const pat of SECRET_PATTERNS) {
    if (pat.test(base)) return true;
  }
  return false;
}

function shouldIgnoreFile(filePath, stats) {
  const base = path.basename(filePath);
  if (LOCKFILE_NAMES.has(base)) return true;
  if (isSecretFile(filePath)) return true;
  if (stats.size > MAX_FILE_SIZE) return true;
  return false;
}

function getLanguage(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_LANG[ext] || null;
}

function extractSymbols(content, lang) {
  const patterns = LANG_SYMBOLS[lang];
  if (!patterns) return [];
  const symbols = [];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(content)) !== null) {
      const name = match[1];
      const line = content.slice(0, match.index).split("\n").length;
      symbols.push({ name, kind: "symbol", line });
    }
  }
  return symbols;
}

function countTerms(text) {
  const counts = new Map();
  const tokens = tokenize(text);
  for (const t of tokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  return counts;
}

function getLineNumbers(content, term) {
  const lines = content.split("\n");
  const results = [];
  const lowerTerm = term.toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(lowerTerm)) {
      results.push(i + 1);
      if (results.length >= MAX_LINES_PER_TERM) break;
    }
  }
  return results;
}

function listProjectFiles(root) {
  let raw = [];
  try {
    const out = cp.execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
      cwd: root, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8"
    });
    raw = out.trim().split("\n").filter(Boolean);
  } catch {
    raw = walkFiles(root);
  }
  const result = [];
  for (const entry of raw) {
    const relPath = typeof entry === "string" ? entry : entry.path;
    if (relPath.split("/").some((p) => IGNORE_DIRS.has(p))) continue;
    const full = typeof entry === "string" ? path.join(root, entry) : entry.full;
    const stats = typeof entry === "string" ? fs.statSync(full) : entry.stats;
    if (stats.isFile() && !shouldIgnoreFile(full, stats)) {
      result.push({ path: relPath, full, stats });
    }
  }
  return result;
}

function walkFiles(dir, root = dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (IGNORE_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkFiles(full, root, out);
    } else {
      const rel = path.relative(root, full).split(path.sep).join("/");
      out.push({ path: rel, full, stats: fs.statSync(full) });
    }
  }
  return out;
}

function buildCodeIndex(root, options = {}) {
  const { rebuild = false, stats = false } = options;
  const startTime = Date.now();
  const indexPath = path.join(root, INDEX_FILE);

  let oldIndex = { files: {}, vocab: {}, glossary: {} };
  if (!rebuild && fs.existsSync(indexPath)) {
    try {
      oldIndex = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    } catch {
      oldIndex = { files: {}, vocab: {}, glossary: {} };
    }
  }

  const glossaryPath = path.join(root, GLOSSARY_FILE);
  let glossary = {};
  if (fs.existsSync(glossaryPath)) {
    try {
      glossary = JSON.parse(fs.readFileSync(glossaryPath, "utf8"));
    } catch {}
  }

  const files = listProjectFiles(root);
  const newIndex = { files: {}, vocab: {}, glossary };
  let processed = 0, skipped = 0;

  for (const { path: relPath, full, stats } of files) {
    const key = relPath;
    const oldFile = oldIndex.files[key];
    if (!rebuild && oldFile && oldFile.size === stats.size && oldFile.mtime === stats.mtime.toISOString()) {
      newIndex.files[key] = oldFile;
      skipped++;
      continue;
    }

    let content = "";
    try {
      content = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }

    if (isBinaryFile(full) || isMinified(full, content)) {
      continue;
    }

    const lineCount = content.split("\n").length;
    const lang = getLanguage(full);
    const symbols = lang ? extractSymbols(content, lang) : [];
    const pathTokens = tokenize(relPath, true);
    const termCounts = countTerms(content);
    const sortedTerms = [...termCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS_PER_FILE);
    const topTerms = {};
    const termLines = {};
    for (const [term, count] of sortedTerms) {
      topTerms[term] = count;
      termLines[term] = getLineNumbers(content, term);
    }

    newIndex.files[key] = {
      path: relPath,
      size: stats.size,
      mtime: stats.mtime.toISOString(),
      lineCount,
      pathTokens,
      symbols,
      terms: topTerms,
      termLines
    };
    processed++;
  }

  for (const key of Object.keys(oldIndex.files)) {
    if (!newIndex.files[key]) {
      const full = path.join(root, key);
      if (!fs.existsSync(full)) {
        continue;
      }
    }
  }

  const N = Object.keys(newIndex.files).length;
  const df = new Map();
  const pathOrSymbol = new Set();
  for (const file of Object.values(newIndex.files)) {
    const seen = new Set();
    for (const t of file.pathTokens) { seen.add(t); pathOrSymbol.add(t); }
    for (const s of file.symbols) { seen.add(s.name.toLowerCase()); pathOrSymbol.add(s.name.toLowerCase()); }
    for (const t of Object.keys(file.terms)) seen.add(t);
    for (const t of seen) {
      df.set(t, (df.get(t) || 0) + 1);
    }
  }

  const vocab = {};
  for (const [term, count] of df) {
    const isGeneric = GENERIC_STOPLIST.has(term) || (N > 0 && count / N > 0.25);
    const idf = N > 0 ? Math.log(N / count) : 0;
    vocab[term] = { df: count, idf: isGeneric ? idf * 0.1 : idf, generic: isGeneric, pathOrSymbol: pathOrSymbol.has(term) };
  }
  newIndex.vocab = vocab;

  fs.writeFileSync(indexPath, JSON.stringify(newIndex, null, 2));

  if (stats) {
    const symbolCount = Object.values(newIndex.files).reduce((n, f) => n + f.symbols.length, 0);
    const indexSize = fs.statSync(indexPath).size;
    console.log(`Files indexed: ${N}`);
    console.log(`Symbols found: ${symbolCount}`);
    console.log(`Index size: ${indexSize} bytes`);
    console.log(`Build time: ${Date.now() - startTime}ms`);
    console.log(`Processed: ${processed}, Skipped (unchanged): ${skipped}`);
  }

  return newIndex;
}

function loadIndex(root) {
  const indexPath = path.join(root, INDEX_FILE);
  if (!fs.existsSync(indexPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(indexPath, "utf8"));
  } catch {
    return null;
  }
}

function ensureIndex(root, options = {}) {
  const index = loadIndex(root);
  if (!index || options.rebuild) {
    return buildIndex(root, options);
  }
  return index;
}

function getKeywords(root, top = 40) {
  const index = loadIndex(root);
  if (!index) return [];
  const vocab = index.vocab;
  const entries = Object.entries(vocab)
    .filter(([_, v]) => !v.generic && v.df >= 2 && v.pathOrSymbol)
    .map(([term, v]) => ({ term, idf: v.idf, files: v.df }))
    .sort((a, b) => b.idf - a.idf)
    .slice(0, top);
  return entries;
}

function loadGlossary(root) {
  const glossaryPath = path.join(root, GLOSSARY_FILE);
  if (!fs.existsSync(glossaryPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(glossaryPath, "utf8"));
  } catch {
    return {};
  }
}

function saveGlossary(root, glossary) {
  const glossaryPath = path.join(root, GLOSSARY_FILE);
  fs.writeFileSync(glossaryPath, JSON.stringify(glossary, null, 2));
}

function glossaryAdd(root, term, aliases) {
  const glossary = loadGlossary(root);
  if (!glossary[term]) glossary[term] = [];
  for (const a of aliases) {
    if (!glossary[term].includes(a)) glossary[term].push(a);
    if (!glossary[a]) glossary[a] = [];
    if (!glossary[a].includes(term)) glossary[a].push(term);
  }
  saveGlossary(root, glossary);
}

function glossaryRemove(root, term) {
  const glossary = loadGlossary(root);
  const aliases = glossary[term] || [];
  delete glossary[term];
  for (const a of aliases) {
    const list = glossary[a];
    if (list) {
      const idx = list.indexOf(term);
      if (idx >= 0) list.splice(idx, 1);
      if (list.length === 0) delete glossary[a];
    }
  }
  saveGlossary(root, glossary);
}

function glossaryList(root) {
  return loadGlossary(root);
}

function resolveGlossary(term, glossary) {
  const visited = new Set();
  const results = new Set([term]);
  const queue = [term];
  while (queue.length) {
    const t = queue.shift();
    if (visited.has(t)) continue;
    visited.add(t);
    const aliases = glossary[t] || [];
    for (const a of aliases) {
      if (!results.has(a)) {
        results.add(a);
        queue.push(a);
      }
    }
  }
  return [...results];
}

module.exports = {
  buildCodeIndex,
  loadIndex,
  ensureIndex,
  getKeywords,
  loadGlossary,
  saveGlossary,
  glossaryAdd,
  glossaryRemove,
  glossaryList,
  resolveGlossary,
  tokenize,
  stem,
  INDEX_FILE,
  GLOSSARY_FILE,
  MAX_FILE_SIZE,
  MAX_TERMS_PER_FILE,
  MAX_LINES_PER_TERM,
  IGNORE_DIRS,
  LOCKFILE_NAMES,
  MINIFIED_NAMES,
  SECRET_PATTERNS,
  LANG_SYMBOLS,
  EXT_TO_LANG,
  GENERIC_STOPLIST,
  ENGLISH_STOPWORDS,
};
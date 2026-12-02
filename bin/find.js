"use strict";

const fs = require("fs");
const path = require("path");
const {
  loadIndex,
  buildCodeIndex,
  loadGlossary,
  resolveGlossary,
  tokenize,
  stem,
  GENERIC_STOPLIST,
  ENGLISH_STOPWORDS,
} = require("./index.js");

const MAX_OUTPUT_CHARS = 1600;
const MAX_TOKENS = 400;
const TEST_DIR_PATTERNS = [/test/, /spec/, /mock/, /fixture/, /generated/, /dist/];

function isTestFile(filePath) {
  const lower = filePath.toLowerCase();
  return TEST_DIR_PATTERNS.some(p => p.test(lower));
}

function processQuery(query, vocab, glossary) {
  const tokens = tokenize(query);
  const filtered = tokens.filter(t => !ENGLISH_STOPWORDS.has(t));
  const stemmed = filtered.map(t => stem(t));

  const found = [];
  const notFound = [];
  const usedAliases = new Map();

  for (const term of stemmed) {
    if (vocab[term]) {
      found.push(term);
      continue;
    }
    const aliases = resolveGlossary(term, glossary);
    let matched = false;
    for (const alias of aliases) {
      if (vocab[alias]) {
        found.push(alias);
        usedAliases.set(alias, term);
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const vocabTerm of Object.keys(vocab)) {
        if (vocabTerm.length >= 4 && vocabTerm.startsWith(term)) {
          found.push(vocabTerm);
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      for (const vocabTerm of Object.keys(vocab)) {
        if (editDistance(term, vocabTerm) <= 1) {
          found.push(vocabTerm);
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      notFound.push(term);
    }
  }

  return { found: [...new Set(found)], notFound: [...new Set(notFound)], usedAliases };
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const matrix = Array(b.length + 1).fill(null).map(() => Array(a.length + 1).fill(null));
  for (let i = 0; i <= a.length; i++) matrix[0][i] = i;
  for (let j = 0; j <= b.length; j++) matrix[j][0] = j;
  for (let j = 1; j <= b.length; j++) {
    for (let i = 1; i <= a.length; i++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(
        matrix[j][i - 1] + 1,
        matrix[j - 1][i] + 1,
        matrix[j - 1][i - 1] + cost
      );
    }
  }
  return matrix[b.length][a.length];
}

function scoreFile(file, queryTerms, includeTests) {
  if (!queryTerms.length) return 0;

  let score = 0;
  let specificCount = 0;
  let matchedTerms = new Set();

  for (const term of queryTerms) {
    const v = file.vocab ? file.vocab[term] : { idf: 1, generic: false };
    const weight = v.idf || 1;
    const isGeneric = v.generic || GENERIC_STOPLIST.has(term);

    let termScore = 0;
    if (file.pathTokens && file.pathTokens.includes(term)) {
      termScore += weight * 3;
      matchedTerms.add(term);
    }
    if (file.symbols && file.symbols.some(s => s.name.toLowerCase().includes(term.toLowerCase()))) {
      termScore += weight * 2;
      matchedTerms.add(term);
    }
    if (file.terms && file.terms[term]) {
      termScore += weight * 1 * Math.log(1 + file.terms[term]);
      matchedTerms.add(term);
    }

    if (termScore > 0 && !isGeneric) specificCount++;
    score += termScore;
  }

  if (specificCount === 0 && matchedTerms.size > 0) {
    return 0;
  }

  if (specificCount > 1) {
    score *= Math.pow(1.5, specificCount - 1);
  }

  const isTest = isTestFile(file.path);
  if (isTest && !includeTests && !queryTerms.some(t => /test|spec|mock|fixture/.test(t))) {
    score *= 0.3;
  }

  return score;
}

function selectRanges(file, queryTerms, maxRanges = 3) {
  const lineCount = file.lineCount || 0;
  const symbols = (file.symbols || []).slice().sort((a, b) => a.line - b.line);
  const windows = [];

  for (const term of queryTerms) {
    const termLines = file.termLines?.[term] || [];
    for (const lineNum of termLines) {
      const start = Math.max(1, lineNum - 8);
      const end = Math.min(lineCount, lineNum + 8);
      let label = null;
      for (const s of symbols) {
        if (s.line <= lineNum) label = s.name;
        else break;
      }
      windows.push({ start, end, label, term });
    }
  }

  windows.sort((a, b) => a.start - b.start);

  const merged = [];
  for (const w of windows) {
    if (merged.length === 0) {
      merged.push({ ...w });
    } else {
      const last = merged[merged.length - 1];
      if (w.start <= last.end + 1) {
        last.end = Math.max(last.end, w.end);
        if (w.label && (!last.label || w.start < last.start)) {
          last.label = w.label;
        }
      } else {
        merged.push({ ...w });
      }
    }
  }

  return merged.slice(0, maxRanges).map(w => ({
    start: w.start,
    end: w.end,
    label: w.label,
    terms: [...new Set(queryTerms.filter(t => file.termLines?.[t]?.some(l => l >= w.start && l <= w.end)))]
  }));
}

function findContext(root, query, options = {}) {
  const { top = 8, ranges = 3, json = false, includeTests = false } = options;

  // Build on demand, or incrementally refresh when files change (skip unchanged).
  let index = loadIndex(root);
  if (!index || Object.keys(index.files).length === 0) {
    index = buildCodeIndex(root, { rebuild: false, stats: false });
  } else {
    index = buildCodeIndex(root, { rebuild: false, stats: false });
  }

  if (!index || Object.keys(index.files).length === 0) {
    return json
      ? { results: [], termsUsed: [], notFound: ["(index empty or missing)"] }
      : "Index not found. Run: possumagent index --rebuild";
  }

  const vocab = index.vocab;
  const glossary = loadGlossary(root);
  const { found, notFound, usedAliases } = processQuery(query, vocab, glossary);

  const allGeneric = found.length > 0 && found.every((t) => vocab[t] && vocab[t].generic);
  if (!found.length || allGeneric) {
    const msg = "Query contains only generic terms (get, data, page, etc.). Please add more specific words.";
    return json ? { results: [], termsUsed: found, notFound, message: msg } : msg;
  }

  const scored = Object.values(index.files)
    .map(file => ({ file, score: scoreFile(file, found, includeTests) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, top);

  if (scored.length === 0) {
    const msg = "No files matched the query.";
    return json ? { results: [], termsUsed: found, notFound, message: msg } : msg;
  }

  const dirBoost = new Map();
  for (const { file } of scored.slice(0, 5)) {
    const dir = path.dirname(file.path);
    dirBoost.set(dir, (dirBoost.get(dir) || 0) + 1);
  }
  for (const { file, score } of scored) {
    const dir = path.dirname(file.path);
    if ((dirBoost.get(dir) || 0) > 1) {
      scored.find(x => x.file === file).score *= 1.1;
    }
  }
  scored.sort((a, b) => b.score - a.score);

  const results = scored.map(({ file }) => {
    const fileRanges = selectRanges(file, found, ranges);
    return {
      path: file.path,
      lineCount: file.lineCount || 0,
      ranges: fileRanges,
      symbols: file.symbols?.map(s => s.name) || [],
    };
  });

  const termsUsed = [...found];
  for (const [alias, original] of usedAliases) {
    if (!termsUsed.includes(original)) termsUsed.push(original);
  }

  if (json) {
    return { results, termsUsed, notFound };
  }

  let output = "";
  let totalLines = 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const rangeStrs = r.ranges.map(w => {
      totalLines += w.end - w.start + 1;
      const label = w.label ? ` ${w.label}` : "";
      return `L${w.start}-${w.end}${label}`;
    }).join("; ");
    output += `${i + 1}. ${r.path}  ${rangeStrs}  [${termsUsed.slice(0, 5).join(", ")}]\n`;
    if (output.length > MAX_OUTPUT_CHARS) break;
  }

  output += `\nTerms used: ${termsUsed.join(", ")}`;
  if (notFound.length) {
    output += `\nNot found: ${notFound.join(", ")}`;
    if (notFound.some(t => glossary[t])) {
      output += ` (add an alias: possumagent glossary add ${notFound[0]} <alias>)`;
    }
  }

  const originalLines = results.reduce((n, r) => n + (r.lineCount || 0), 0);
  output += `\nReads ~${totalLines} lines instead of ~${originalLines} in these files.`;

  return output;
}

function findForTaskLedger(root, query) {
  const result = findContext(root, query, { top: 6, ranges: 1, json: true });
  if (!result.results || !result.results.length) return "";
  return result.results.map(r => {
    const range = r.ranges[0];
    return range ? `${r.path} L${range.start}-${range.end}` : "";
  }).filter(Boolean).slice(0, 6).join("; ");
}

module.exports = {
  findContext,
  findForTaskLedger,
  processQuery,
  scoreFile,
  selectRanges,
  editDistance,
};
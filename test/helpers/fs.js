"use strict";

const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function assertExists(filePath, message) {
  assert.ok(fs.existsSync(filePath), message || `expected path to exist: ${filePath}`);
}

function assertNotExists(filePath, message) {
  assert.ok(!fs.existsSync(filePath), message || `expected path to not exist: ${filePath}`);
}

function assertFileContent(filePath, expected, message) {
  const actual = fs.readFileSync(filePath, "utf8");
  assert.strictEqual(actual, expected, message || `content mismatch for ${filePath}`);
}

function assertIsSymlink(filePath, message) {
  const st = fs.lstatSync(filePath);
  assert.ok(st.isSymbolicLink(), message || `expected symlink: ${filePath}`);
}

function assertSymlinkPointsTo(linkPath, expectedTarget, message) {
  const actual = fs.readlinkSync(linkPath);
  assert.strictEqual(
    actual,
    expectedTarget,
    message || `symlink ${linkPath} points to ${actual}, expected ${expectedTarget}`
  );
}

function assertIsDir(filePath, message) {
  const st = fs.lstatSync(filePath);
  assert.ok(st.isDirectory(), message || `expected directory: ${filePath}`);
}

function assertIsFile(filePath, message) {
  const st = fs.lstatSync(filePath);
  assert.ok(st.isFile(), message || `expected regular file: ${filePath}`);
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).filter((n) => !n.startsWith(".")).sort();
  } catch {
    return [];
  }
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

module.exports = {
  readFile,
  writeFile,
  assertExists,
  assertNotExists,
  assertFileContent,
  assertIsSymlink,
  assertSymlinkPointsTo,
  assertIsDir,
  assertIsFile,
  listDir,
  cleanup,
};

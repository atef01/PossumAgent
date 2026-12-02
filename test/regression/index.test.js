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

async function initProject(root, env, extraArgs = []) {
  const res = await runCli(["init", "--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup", ...extraArgs], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

function readConfig(root) {
  return JSON.parse(readFile(`${root}/.possum-agent.json`));
}

describe("index command", () => {
  test("index on enables indexing and logs confirmation", async () => {
    const root = makeTempDir("possum-index-on-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Start with index off so we can verify it gets turned on
      await initProject(root, env);
      await runCli(["index", "off"], { cwd: root, env });

      const res = await runCli(["index", "on"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `index on failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Index on."), `should log Index on.: ${res.stdout}`);

      const cfg = readConfig(root);
      assert.strictEqual(cfg.index, true, "config index should be true");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("index off disables indexing and logs confirmation", async () => {
    const root = makeTempDir("possum-index-off-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Default index is true after init, so turn it off
      await initProject(root, env);

      const res = await runCli(["index", "off"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `index off failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Index off."), `should log Index off.: ${res.stdout}`);

      const cfg = readConfig(root);
      assert.strictEqual(cfg.index, false, "config index should be false");
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("index without argument returns usage error", async () => {
    const root = makeTempDir("possum-index-noarg-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["index"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `index without arg should exit 1`);
      assert.ok(res.stderr.includes("usage: possumagent index on|off|rebuild [--stats]"), `should report usage error: ${res.stderr}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("index invalid returns usage error", async () => {
    const root = makeTempDir("possum-index-invalid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["index", "invalid"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `index invalid should exit 1`);
      assert.ok(res.stderr.includes("usage: possumagent index on|off|rebuild [--stats]"), `should report usage error: ${res.stderr}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("index rebuild positional command runs successfully", async () => {
    const root = makeTempDir("possum-index-rebuild-pos-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["index", "rebuild", "--stats"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `index rebuild positional failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Files indexed:"), `should index files: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });

  test("index --rebuild --stats flag form runs successfully", async () => {
    const root = makeTempDir("possum-index-rebuild-flag-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["index", "--rebuild", "--stats"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `index --rebuild --stats failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Files indexed:"), `should index files: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv();
    }
  });
});

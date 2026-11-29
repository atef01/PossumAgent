"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { buildEnv, makeTempDir, removeDir } = require("./helpers/env.js");
const { runCli } = require("./helpers/spawn.js");
const { cleanup } = require("./helpers/fs.js");

const BASE_ARGS = ["--agents=claude", "--share=skills", "--no-layers", "--link", "--yes"];

describe("smoke tests", () => {
  test("help lists available commands", async () => {
    const root = makeTempDir("possum-smoke-help-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["--help"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `help failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("init"), "help should mention init");
      assert.ok(res.stdout.includes("sync"), "help should mention sync");
      assert.ok(res.stdout.includes("uninstall"), "help should mention uninstall");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("list shows configured agents after init", async () => {
    const root = makeTempDir("possum-smoke-list-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const res = await runCli(["list"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `list failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("claude"), "list should show claude");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor reports no problems on a healthy project", async () => {
    const root = makeTempDir("possum-smoke-doctor-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("No problems"), `doctor should report no problems, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("list-skills lists discovered skills", async () => {
    const root = makeTempDir("possum-smoke-list-skills-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const res = await runCli(["list-skills"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `list-skills failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("example"), "list-skills should show example skill");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

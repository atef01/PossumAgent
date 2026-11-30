"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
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

  test("NO_COLOR disables ANSI codes in help output", async () => {
    const root = makeTempDir("possum-smoke-nocolor-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["--help"], { cwd: root, env: { ...env, NO_COLOR: "1" } });
      assert.strictEqual(res.code, 0, `help failed: ${res.stderr}`);
      assert.ok(!res.stdout.includes("\x1b["), "should not contain ANSI codes with NO_COLOR=1: " + res.stdout);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("NO_COLOR empty string disables ANSI codes", async () => {
    const root = makeTempDir("possum-smoke-nocolor-empty-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["--help"], { cwd: root, env: { ...env, NO_COLOR: "" } });
      assert.strictEqual(res.code, 0, `help failed: ${res.stderr}`);
      assert.ok(!res.stdout.includes("\x1b["), "should not contain ANSI codes with NO_COLOR='': " + res.stdout);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("NO_COLOR empty string overrides FORCE_COLOR=1 (TTY-like)", async () => {
    const root = makeTempDir("possum-smoke-nocolor-force-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // FORCE_COLOR=1 simulates TTY (forces colors on); NO_COLOR='' must override
      const res = await runCli(["--help"], { cwd: root, env: { ...env, NO_COLOR: "", FORCE_COLOR: "1" } });
      assert.strictEqual(res.code, 0, `help failed: ${res.stderr}`);
      assert.ok(!res.stdout.includes("\x1b["), "should not contain ANSI codes with NO_COLOR='' + FORCE_COLOR=1: " + res.stdout);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("non-TTY output has no ANSI codes", async () => {
    const root = makeTempDir("possum-smoke-nontty-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Pipe output through cat to make stdout non-TTY
      const { spawn } = require("child_process");
      const proc = spawn("node", [require("path").resolve(__dirname, "..", "..", "bin", "cli.js"), "--help"], {
        cwd: root,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      proc.stdout.on("data", (d) => (stdout += d.toString()));
      await new Promise((res) => proc.on("close", res));
      assert.ok(!stdout.includes("\x1b["), "non-TTY output should not contain ANSI codes: " + stdout);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("MCP stdout remains valid JSON-RPC without ANSI codes", async () => {
    const root = makeTempDir("possum-smoke-mcp-json-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await runCli(["init", ...BASE_ARGS, "--share=skills,docs,mcp"], { cwd: root, env });

      const { spawn } = require("child_process");
      const mcpPath = require("path").resolve(__dirname, "..", "..", "bin", "mcp.js");
      const proc = spawn("node", [mcpPath, "--cwd=" + root], {
        cwd: root,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      proc.stdout.on("data", (d) => (stdout += d.toString()));
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } } }) + "\n");
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
      proc.stdin.end();
      await new Promise((res) => proc.on("close", res));

      const lines = stdout.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        const parsed = JSON.parse(line);
        assert.ok(parsed.jsonrpc === "2.0", "line should be valid JSON-RPC: " + line);
        assert.ok(!line.includes("\x1b["), "MCP stdout should not contain ANSI codes: " + line);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

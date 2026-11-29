"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { buildEnv, makeTempDir, removeDir } = require("../helpers/env.js");
const { runCli } = require("../helpers/spawn.js");
const {
  readFile,
  writeFile,
  assertExists,
  assertFileContent,
  assertNotExists,
  listDir,
  cleanup,
} = require("../helpers/fs.js");

const BASE_ARGS = ["--agents=claude", "--share=skills", "--no-layers", "--link", "--yes"];

describe("uninstall", () => {
  test("uninstall --restore restores original instruction files", async () => {
    const root = makeTempDir("possum-uninstall-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const agentsContent = "# My AGENTS.md\n\nCustom root instructions.\n";
      const claudeContent = "# Claude\n\nClaude custom.\n";
      const geminiContent = "# Gemini\n\nGemini custom.\n";

      writeFile(`${root}/AGENTS.md`, agentsContent);
      writeFile(`${root}/CLAUDE.md`, claudeContent);
      writeFile(`${root}/GEMINI.md`, geminiContent);

      const initRes = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const restoreRes = await runCli(["uninstall", "--restore", "--yes"], {
        cwd: root,
        env,
      });
      assert.strictEqual(restoreRes.code, 0, `uninstall --restore failed: ${restoreRes.stderr}`);

      assertFileContent(`${root}/AGENTS.md`, agentsContent, "restored AGENTS.md should match original");
      assertFileContent(`${root}/CLAUDE.md`, claudeContent, "restored CLAUDE.md should match original");
      assertFileContent(`${root}/GEMINI.md`, geminiContent, "restored GEMINI.md should match original");
      assertNotExists(`${root}/.possum-agent.json`, "config should be removed after uninstall");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("uninstall without --restore removes links but keeps backups", async () => {
    const root = makeTempDir("possum-uninstall-norestore-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# My AGENTS.md\n\nCustom root instructions.\n");

      const initRes = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const res = await runCli(["uninstall", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `uninstall failed: ${res.stderr}`);

      assertNotExists(`${root}/.possum-agent.json`, "config should be removed after uninstall");
      assert.ok(listDir(`${root}/.possum-agent-backup`).length > 0, "backups should remain without --restore");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

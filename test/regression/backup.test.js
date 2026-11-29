"use strict";

const fs = require("fs");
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

const BASE_ARGS = ["--agents=claude,cursor,codex,gemini", "--share=skills", "--no-layers", "--link", "--yes"];

function latestBackupDir(root) {
  const backupRoot = `${root}/.possum-agent-backup`;
  const entries = listDir(backupRoot);
  assert.ok(entries.length > 0, "expected at least one backup generation directory");
  return entries.sort().pop();
}

function readManifest(root, tsDir) {
  const content = readFile(`${root}/.possum-agent-backup/${tsDir}/manifest.json`);
  return JSON.parse(content);
}

describe("backup and restoration", () => {
  test("existing AGENTS.md is backed up on init", async () => {
    const root = makeTempDir("possum-backup-agents-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# My AGENTS.md\n\nCustom root instructions.\n");

      const res = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);

      const tsDir = latestBackupDir(root);
      assertExists(
        `${root}/.possum-agent-backup/${tsDir}/AGENTS.md`,
        "AGENTS.md should be present in backup"
      );
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/AGENTS.md`,
        "# My AGENTS.md\n\nCustom root instructions.\n",
        "backed-up AGENTS.md should match original exactly"
      );
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("existing CLAUDE.md and GEMINI.md are backed up on init", async () => {
    const root = makeTempDir("possum-backup-claude-gemini-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/CLAUDE.md`, "# Claude\n\nClaude custom.\n");
      writeFile(`${root}/GEMINI.md`, "# Gemini\n\nGemini custom.\n");

      const res = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);

      const tsDir = latestBackupDir(root);
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/CLAUDE.md`,
        "# Claude\n\nClaude custom.\n",
        "backed-up CLAUDE.md should match original"
      );
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/GEMINI.md`,
        "# Gemini\n\nGemini custom.\n",
        "backed-up GEMINI.md should match original"
      );
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("backup manifest lists backed-up paths", async () => {
    const root = makeTempDir("possum-manifest-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# My AGENTS.md\n\nCustom root instructions.\n");
      writeFile(`${root}/CLAUDE.md`, "# Claude\n\nClaude custom.\n");

      const res = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);

      const tsDir = latestBackupDir(root);
      const manifest = readManifest(root, tsDir);
      assert.ok(Array.isArray(manifest.items), "manifest.items should be an array");
      assert.ok(manifest.items.includes("AGENTS.md"), "manifest should include AGENTS.md");
      assert.ok(manifest.items.includes("CLAUDE.md"), "manifest should include CLAUDE.md");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("uninstall --restore restores original files byte-identical", async () => {
    const root = makeTempDir("possum-restore-");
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
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("repeated initialization retains earlier backup generations", async () => {
    const root = makeTempDir("possum-multi-backup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# First AGENTS.md\n\nOriginal content.\n");

      const firstRes = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(firstRes.code, 0, `first init failed: ${firstRes.stderr}`);

      const firstBackupDirs = listDir(`${root}/.possum-agent-backup`);
      assert.ok(firstBackupDirs.length >= 1, "first init should create a backup directory");
      const firstTsDir = firstBackupDirs.sort().pop();

      // Break the symlinked root AGENTS.md and replace with a new real file,
      // then remove config so init treats the project as fresh.
      fs.rmSync(`${root}/AGENTS.md`);
      writeFile(`${root}/AGENTS.md`, "# Second AGENTS.md\n\nNew content.\n");
      removeDir(`${root}/.possum-agent.json`);

      const secondRes = await runCli(["init", "--force", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(secondRes.code, 0, `second init failed: ${secondRes.stderr}`);

      const secondBackupDirs = listDir(`${root}/.possum-agent-backup`);
      assert.ok(
        secondBackupDirs.length >= 2,
        `expected at least 2 backup generations, found ${secondBackupDirs.length}`
      );

      const firstManifest = readManifest(root, firstTsDir);
      assert.ok(firstManifest.items.includes("AGENTS.md"), "first backup should still list AGENTS.md");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

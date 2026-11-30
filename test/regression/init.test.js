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

const BASE_ARGS = ["--agents=claude,cursor,codex,gemini", "--share=skills", "--no-layers", "--link", "--yes"];

describe("initialization", () => {
  test("--no-backup leaves existing AGENTS.md unchanged and creates no backup dir", async () => {
    const root = makeTempDir("possum-nobackup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const originalContent = "# My AGENTS.md\n\nCustom root instructions.\n";
      writeFile(`${root}/AGENTS.md`, originalContent);

      const res = await runCli(
        ["init", "--no-backup", ...BASE_ARGS],
        { cwd: root, env }
      );
      assert.strictEqual(res.code, 0, `init --no-backup failed: ${res.stderr}`);

      assertFileContent(`${root}/AGENTS.md`, originalContent, "AGENTS.md should remain unchanged with --no-backup");
      assertNotExists(`${root}/.possum-agent-backup`, "--no-backup should not create a backup directory");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("init with existing agent instruction files backs them up", async () => {
    const root = makeTempDir("possum-init-existing-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# My AGENTS.md\n\nCustom root instructions.\n");
      writeFile(`${root}/CLAUDE.md`, "# Claude\n\nClaude custom.\n");
      writeFile(`${root}/GEMINI.md`, "# Gemini\n\nGemini custom.\n");

      const res = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);

      const tsDir = listDir(`${root}/.possum-agent-backup`).sort().pop();
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/AGENTS.md`,
        "# My AGENTS.md\n\nCustom root instructions.\n"
      );
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/CLAUDE.md`,
        "# Claude\n\nClaude custom.\n"
      );
      assertFileContent(
        `${root}/.possum-agent-backup/${tsDir}/GEMINI.md`,
        "# Gemini\n\nGemini custom.\n"
      );
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("repeated initialization with --force does not lose configuration", async () => {
    const root = makeTempDir("possum-reinit-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const firstRes = await runCli(["init", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(firstRes.code, 0, `first init failed: ${firstRes.stderr}`);

      assertExists(`${root}/.possum-agent.json`, "config should exist after first init");
      assertExists(`${root}/.agents`, "shared folder should exist after first init");

      const secondRes = await runCli(["init", "--force", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(secondRes.code, 0, `second init --force failed: ${secondRes.stderr}`);

      assertExists(`${root}/.possum-agent.json`, "config should still exist after re-init");
      assertExists(`${root}/.agents`, "shared folder should still exist after re-init");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("init --dry-run does not modify the project", async () => {
    const root = makeTempDir("possum-dryrun-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      writeFile(`${root}/AGENTS.md`, "# My AGENTS.md\n\nCustom root instructions.\n");
      writeFile(`${root}/CLAUDE.md`, "# Claude\n\nClaude custom.\n");

      const beforeAgents = readFile(`${root}/AGENTS.md`);
      const beforeClaude = readFile(`${root}/CLAUDE.md`);

      const res = await runCli(["init", "--dry-run", ...BASE_ARGS], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init --dry-run failed: ${res.stderr}`);

      assertFileContent(`${root}/AGENTS.md`, beforeAgents, "AGENTS.md should be unchanged after dry-run");
      assertFileContent(`${root}/CLAUDE.md`, beforeClaude, "CLAUDE.md should be unchanged after dry-run");
      assertNotExists(`${root}/.agents`, "--dry-run should not create shared folder");
      assertNotExists(`${root}/.possum-agent.json`, "--dry-run should not create config");
      assertNotExists(`${root}/.possum-agent-backup`, "--dry-run should not create backup dir");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("init --agents=all --yes generates all six agent folders", async () => {
    const root = makeTempDir("possum-init-all-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["init", "--agents=all", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init --agents=all failed: ${res.stderr}`);

      assertExists(`${root}/.claude`, ".claude should exist");
      assertExists(`${root}/.cursor`, ".cursor should exist");
      assertExists(`${root}/.codex`, ".codex should exist");
      assertExists(`${root}/.gemini`, ".gemini should exist");
      assertExists(`${root}/.github`, ".github should exist");
      assertExists(`${root}/.kilo`, ".kilo should exist");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("init --agents=kilo --yes generates .kilo folder", async () => {
    const root = makeTempDir("possum-init-kilo-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const res = await runCli(["init", "--agents=kilo", "--share=skills,rules,prompts", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `init --agents=kilo failed: ${res.stderr}`);

      assertExists(`${root}/.kilo`, ".kilo should exist");
      assertExists(`${root}/.kilo/skills`, ".kilo/skills should exist");
      assertExists(`${root}/.kilo/rules`, ".kilo/rules should exist");
      assertExists(`${root}/.kilo/commands`, ".kilo/commands should exist");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

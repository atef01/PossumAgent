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
  listDir,
  cleanup,
} = require("../helpers/fs.js");

const BASE_ARGS = ["--agents=claude", "--share=skills", "--no-layers", "--link", "--yes"];

describe("synchronization", () => {
  test("repeated sync is idempotent", async () => {
    const root = makeTempDir("possum-sync-idempotent-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const firstSync = await runCli(["sync"], { cwd: root, env });
      assert.strictEqual(firstSync.code, 0, `first sync failed: ${firstSync.stderr}`);

      const stateAfterFirst = {
        agentsContent: readFile(`${root}/.agents/AGENTS.md`),
        skillsDir: listDir(`${root}/.agents/skills`).sort(),
      };

      const secondSync = await runCli(["sync"], { cwd: root, env });
      assert.strictEqual(secondSync.code, 0, `second sync failed: ${secondSync.stderr}`);

      const stateAfterSecond = {
        agentsContent: readFile(`${root}/.agents/AGENTS.md`),
        skillsDir: listDir(`${root}/.agents/skills`).sort(),
      };

      assert.deepStrictEqual(stateAfterSecond, stateAfterFirst, "sync should be idempotent");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("manual edits to shared AGENTS.md survive sync outside index block", async () => {
    const root = makeTempDir("possum-sync-manual-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const agentsPath = `${root}/.agents/AGENTS.md`;
      let content = readFile(agentsPath);
      content += "\n# Manual team rule\n- Always run lint before committing.\n";
      writeFile(agentsPath, content);

      const syncRes = await runCli(["sync"], { cwd: root, env });
      assert.strictEqual(syncRes.code, 0, `sync failed: ${syncRes.stderr}`);

      const afterContent = readFile(agentsPath);
      assert.ok(
        afterContent.includes("# Manual team rule"),
        "manual edits should survive sync"
      );
      assert.ok(
        afterContent.includes("- Always run lint before committing."),
        "manual rule should survive sync"
      );
      assert.ok(
        afterContent.includes("<!-- possum-agent:index:start -->"),
        "index block should still be present after sync"
      );
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("sync refreshes the generated index block", async () => {
    const root = makeTempDir("possum-sync-index-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const agentsPath = `${root}/.agents/AGENTS.md`;
      const beforeContent = readFile(agentsPath);
      assert.ok(
        beforeContent.includes("<!-- possum-agent:index:start -->"),
        "index block should be present after init"
      );
      assert.ok(
        beforeContent.includes("example"),
        "example skill should be in index after init"
      );

      const syncRes = await runCli(["sync"], { cwd: root, env });
      assert.strictEqual(syncRes.code, 0, `sync failed: ${syncRes.stderr}`);

      const afterContent = readFile(agentsPath);
      assert.ok(
        afterContent.includes("<!-- possum-agent:index:start -->"),
        "index block should be refreshed by sync"
      );
      assert.ok(
        afterContent.includes("example"),
        "example skill should still be in index after sync"
      );
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("sync --dry-run does not modify files", async () => {
    const root = makeTempDir("possum-sync-dryrun-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const agentsPath = `${root}/.agents/AGENTS.md`;
      const beforeContent = readFile(agentsPath);
      const beforeMtime = fs.statSync(agentsPath).mtimeMs;

      await new Promise((r) => setTimeout(r, 10));

      const res = await runCli(["sync", "--dry-run"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `sync --dry-run failed: ${res.stderr}`);

      const afterContent = readFile(agentsPath);
      const afterMtime = fs.statSync(agentsPath).mtimeMs;

      assert.strictEqual(afterContent, beforeContent, "AGENTS.md content should be unchanged after dry-run");
      assert.ok(afterMtime <= beforeMtime + 1, "AGENTS.md mtime should not change after dry-run");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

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

const BASE_ARGS = ["--agents=claude", "--share=skills,docs", "--no-layers", "--link", "--yes", "--no-backup"];

/**
 * Initialize a fresh temp project with PossumAgent.
 */
async function initProject(root, env, extraArgs = []) {
  const res = await runCli(["init", ...BASE_ARGS, ...extraArgs], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

function readConfig(root) {
  return JSON.parse(readFile(`${root}/.possum-agent.json`));
}

describe("pack management", () => {
  test("pack list shows available and installed packs", async () => {
    const root = makeTempDir("possum-pack-list-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      const res = await runCli(["pack", "list"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack list failed: ${res.stderr}`);

      // Available packs are listed
      assert.ok(res.stdout.includes("Available packs:"), "should list available packs");
      assert.ok(res.stdout.includes("example"), "should list example pack");
      assert.ok(res.stdout.includes("webapp"), "should list webapp pack");
      assert.ok(res.stdout.includes("api"), "should list api pack");
      assert.ok(res.stdout.includes("data"), "should list data pack");

      // Installed packs are listed
      assert.ok(res.stdout.includes("Installed packs:"), "should list installed packs");
      assert.ok(res.stdout.includes("[installed]"), "should mark installed packs");
      assert.ok(res.stdout.includes("example"), "example should be marked installed");

      // Packs installed via init --pack are tracked
      const cfg = readConfig(root);
      assert.ok(cfg.packs && cfg.packs.example, "example pack should be tracked in config");
      const exampleFiles = Object.keys(cfg.packs.example.files || {});
      assert.ok(exampleFiles.length > 0, "example pack should track files");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack list shows no installed packs when none installed", async () => {
    const root = makeTempDir("possum-pack-list-empty-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=empty"]);

      const res = await runCli(["pack", "list"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack list failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("Installed packs:"), "should list installed packs section");
      assert.ok(res.stdout.includes("(none)"), "should show none when no packs installed");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add installs skills and docs into shared folder", async () => {
    const root = makeTempDir("possum-pack-add-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "add", "webapp"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add failed: ${res.stderr}`);
      assert.ok(res.stdout.includes('Added pack "webapp"'), "should report pack added");

      // Skills and docs copied
      assertExists(`${root}/.agents/skills/frontend/SKILL.md`, "frontend skill should exist");
      assert.ok(readFile(`${root}/.agents/skills/frontend/SKILL.md`).includes("Frontend"), "frontend skill should have content");
      assert.ok(readFile(`${root}/.agents/skills/testing/SKILL.md`).includes("Testing"), "testing skill should have content");
      assertExists(`${root}/.agents/docs/conventions.md`, "conventions doc should exist");

      // Pack tracked in config
      const cfg = readConfig(root);
      assert.ok(cfg.packs && cfg.packs.webapp, "webapp pack should be tracked in config");
      assert.ok(cfg.packs.webapp.files["skills/frontend/SKILL.md"], "should track frontend/SKILL.md");
      assert.ok(cfg.packs.webapp.files["skills/testing/SKILL.md"], "should track testing/SKILL.md");
      assert.ok(cfg.packs.webapp.files["docs/conventions.md"], "should track docs/conventions.md");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add synchronizes agent folders and index", async () => {
    const root = makeTempDir("possum-pack-sync-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "add", "webapp"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add failed: ${res.stderr}`);

      // Agent folders linked
      assertExists(`${root}/.claude/skills`, ".claude/skills should exist");
      assertExists(`${root}/.claude/docs`, ".claude/docs should exist");

      // Index updated in shared AGENTS.md
      const agentsMd = readFile(`${root}/.agents/AGENTS.md`);
      assert.ok(agentsMd.includes("frontend"), "index should include frontend skill");
      assert.ok(agentsMd.includes("testing"), "index should include testing skill");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add rejects duplicate installation", async () => {
    const root = makeTempDir("possum-pack-dup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      const res = await runCli(["pack", "add", "example"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, "duplicate pack add should fail");
      assert.ok(res.stderr.includes("already installed"), "should report already installed");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add rejects unknown pack", async () => {
    const root = makeTempDir("possum-pack-unknown-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "add", "nonexistent"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, "unknown pack add should fail");
      assert.ok(res.stderr.includes("unknown pack"), "should report unknown pack");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack list only shows valid pack directories", async () => {
    const root = makeTempDir("possum-pack-list-valid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "list"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack list failed: ${res.stderr}`);

      assert.ok(res.stdout.includes("api"), "should list api pack");
      assert.ok(res.stdout.includes("data"), "should list data pack");
      assert.ok(res.stdout.includes("example"), "should list example pack");
      assert.ok(res.stdout.includes("webapp"), "should list webapp pack");

      assert.ok(!res.stdout.includes("{"), "should not list directories with braces: " + res.stdout);
      assert.ok(!res.stdout.includes("}"), "should not list directories with braces: " + res.stdout);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add rejects invalid pack names", async () => {
    const root = makeTempDir("possum-pack-invalid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "add", "{invalid}"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, "invalid pack name should fail");
      assert.ok(res.stderr.includes("unknown pack"), "should report unknown pack: " + res.stderr);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add --on-conflict=keep preserves existing file", async () => {
    const root = makeTempDir("possum-pack-keep-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Pre-create a file at the same path as a pack file
      writeFile(`${root}/.agents/skills/example/SKILL.md`, "# My custom example skill\n");

      const res = await runCli(["pack", "add", "example", "--on-conflict=keep", "--yes"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, "re-adding same pack should fail (already installed)");

      // Instead, test keep with a different pack that has overlapping file names
      // Use webapp which has testing/ skill - pre-create it
      writeFile(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n");

      const res2 = await runCli(["pack", "add", "webapp", "--on-conflict=keep", "--yes"], { cwd: root, env });
      assert.strictEqual(res2.code, 0, `pack add keep failed: ${res2.stderr}`);
      assertFileContent(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n", "existing file should be preserved under keep");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add --on-conflict=rename preserves both versions", async () => {
    const root = makeTempDir("possum-pack-rename-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Pre-create conflicting file
      writeFile(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n");

      const res = await runCli(["pack", "add", "webapp", "--on-conflict=rename", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add rename failed: ${res.stderr}`);

      // Both versions should exist
      assertFileContent(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n", "original should be preserved");
      assertExists(`${root}/.agents/skills/testing/SKILL-from-webapp.md`, "renamed pack file should exist");
      assert.ok(readFile(`${root}/.agents/skills/testing/SKILL-from-webapp.md`).includes("Testing"), "renamed file should have pack content");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add --on-conflict=overwrite replaces existing file with backup", async () => {
    const root = makeTempDir("possum-pack-overwrite-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Init without --no-backup so backups are created
      const initArgs = BASE_ARGS.filter((a) => a !== "--no-backup");
      const res0 = await runCli(["init", ...initArgs], { cwd: root, env });
      assert.strictEqual(res0.code, 0, `init failed: ${res0.stderr}`);

      // Pre-create conflicting file
      writeFile(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n");

      const res = await runCli(["pack", "add", "webapp", "--on-conflict=overwrite", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add overwrite failed: ${res.stderr}`);

      // File should be replaced with pack content
      assert.ok(readFile(`${root}/.agents/skills/testing/SKILL.md`).includes("Testing"), "file should be replaced with pack content");
      assert.ok(!readFile(`${root}/.agents/skills/testing/SKILL.md`).includes("My custom"), "custom content should be gone");

      // Backup should exist
      const backupDirs = listDir(`${root}/.possum-agent-backup`);
      assert.ok(backupDirs.length > 0, "backup directory should exist");
      const tsDir = backupDirs.sort().pop();
      assertExists(`${root}/.possum-agent-backup/${tsDir}/.agents/skills/testing/SKILL.md`, "backup should contain original file");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add --dry-run creates no changes", async () => {
    const root = makeTempDir("possum-pack-dryrun-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const beforeSkills = listDir(`${root}/.agents/skills`);
      const beforeCfg = readConfig(root);

      const res = await runCli(["pack", "add", "webapp", "--dry-run"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add --dry-run failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("[dry-run]"), "should show dry-run prefix");

      // No files created
      assert.deepStrictEqual(listDir(`${root}/.agents/skills`), beforeSkills, "skills folder should be unchanged");
      // Config unchanged
      const afterCfg = readConfig(root);
      assert.deepStrictEqual(afterCfg.packs, beforeCfg.packs, "config should be unchanged");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add --no-backup skips existing files without backup", async () => {
    const root = makeTempDir("possum-pack-nobackup-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Init with --no-backup already set in BASE_ARGS
      await initProject(root, env);

      // Pre-create conflicting file
      writeFile(`${root}/.agents/skills/testing/SKILL.md`, "# My custom testing\n");

      const res = await runCli(["pack", "add", "webapp", "--on-conflict=keep", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add keep failed: ${res.stderr}`);

      // No backup directory created
      assertNotExists(`${root}/.possum-agent-backup`, "--no-backup should not create backup dir");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove removes installed pack files", async () => {
    const root = makeTempDir("possum-pack-remove-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Verify files exist before removal
      assertExists(`${root}/.agents/skills/frontend/SKILL.md`);
      assertExists(`${root}/.agents/docs/conventions.md`);

      const res = await runCli(["pack", "remove", "webapp", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack remove failed: ${res.stderr}`);

      // Pack files removed
      assertNotExists(`${root}/.agents/skills/frontend/SKILL.md`, "frontend skill should be removed");
      assertNotExists(`${root}/.agents/docs/conventions.md`, "conventions doc should be removed");

      // Pack removed from config
      const cfg = readConfig(root);
      assert.ok(!cfg.packs || !cfg.packs.webapp, "webapp should be removed from config packs");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove preserves modified files", async () => {
    const root = makeTempDir("possum-pack-remove-mod-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Modify a pack file
      const frontendPath = `${root}/.agents/skills/frontend/SKILL.md`;
      const original = readFile(frontendPath);
      writeFile(frontendPath, original + "\n# My custom modification\n");

      const res = await runCli(["pack", "remove", "webapp", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack remove failed: ${res.stderr}`);

      // Modified file should be preserved
      assert.ok(readFile(frontendPath).includes("My custom modification"), "modified file should be preserved");

      // Unmodified files should be removed
      assertNotExists(`${root}/.agents/skills/testing/SKILL.md`, "unmodified testing skill should be removed");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove rejects non-installed pack", async () => {
    const root = makeTempDir("possum-pack-remove-none-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "remove", "webapp", "--yes"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, "removing non-installed pack should fail");
      assert.ok(res.stderr.includes("not installed"), "should report not installed");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove --dry-run makes no changes", async () => {
    const root = makeTempDir("possum-pack-remove-dry-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      const beforeFiles = listDir(`${root}/.agents/skills`).sort();
      const beforeCfg = readConfig(root);

      const res = await runCli(["pack", "remove", "webapp", "--dry-run"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack remove --dry-run failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("[dry-run]"), "should show dry-run prefix");

      // No changes
      assert.deepStrictEqual(listDir(`${root}/.agents/skills`).sort(), beforeFiles, "skills should be unchanged");
      const afterCfg = readConfig(root);
      assert.deepStrictEqual(afterCfg.packs, beforeCfg.packs, "config should be unchanged");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove cleans up empty directories", async () => {
    const root = makeTempDir("possum-pack-remove-empty-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // webapp has skills/frontend, skills/testing, docs/conventions
      // After remove, empty skill subdirs should be cleaned up
      const res = await runCli(["pack", "remove", "webapp", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack remove failed: ${res.stderr}`);

      // The skills/ and docs/ dirs may still exist (from init), but pack-specific subdirs should be gone
      assertNotExists(`${root}/.agents/skills/frontend`, "frontend subdir should be removed");
      assertNotExists(`${root}/.agents/skills/testing`, "testing subdir should be removed");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack remove handles missing files gracefully", async () => {
    const root = makeTempDir("possum-pack-remove-missing-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Manually delete a tracked file before removal
      assertExists(`${root}/.agents/skills/frontend/SKILL.md`);
      removeDir(`${root}/.agents/skills/frontend`);

      // pack remove should not crash on missing files
      const res = await runCli(["pack", "remove", "webapp", "--yes"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack remove with missing files failed: ${res.stderr}`);

      // Pack still removed from config
      const cfg = readConfig(root);
      assert.ok(!cfg.packs || !cfg.packs.webapp, "webapp should be removed from config");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("pack add tracks exact file ownership with hashes", async () => {
    const root = makeTempDir("possum-pack-hash-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const res = await runCli(["pack", "add", "api"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `pack add failed: ${res.stderr}`);

      const cfg = readConfig(root);
      assert.ok(cfg.packs && cfg.packs.api, "api pack should be tracked");
      const apiFiles = cfg.packs.api.files;
      assert.ok(apiFiles["skills/api-design/SKILL.md"], "should track api-design/SKILL.md");
      assert.ok(apiFiles["skills/testing/SKILL.md"], "should track testing/SKILL.md");
      assert.ok(apiFiles["docs/api-guidelines.md"], "should track docs/api-guidelines.md");

      // Hashes should be non-empty strings
      for (const [rel, hash] of Object.entries(apiFiles)) {
        assert.ok(typeof hash === "string" && hash.length > 0, `hash for ${rel} should be non-empty`);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

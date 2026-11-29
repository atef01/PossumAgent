"use strict";

const fs = require("fs");
const path = require("path");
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

const BASE_ARGS = ["--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"];

/**
 * Initialize a fresh temp project with PossumAgent.
 */
async function initProject(root, env, extraArgs = []) {
  const res = await runCli(["init", ...BASE_ARGS, ...extraArgs], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

/**
 * Read config from a project root.
 */
function readConfig(root) {
  return JSON.parse(readFile(`${root}/.possum-agent.json`));
}

/**
 * Snapshot all files under a directory (relative path -> content).
 */
function snapshotDir(dir) {
  const snap = {};
  function walk(d) {
    for (const n of listDir(d)) {
      const p = path.join(d, n);
      const st = fs.lstatSync(p);
      const rel = path.relative(dir, p);
      if (st.isSymbolicLink() || st.isFile()) {
        try { snap[rel] = fs.readFileSync(p, "utf8"); } catch { snap[rel] = "<binary>"; }
      } else if (st.isDirectory()) {
        walk(p);
      }
    }
  }
  walk(dir);
  return snap;
}

describe("doctor", () => {
  test("doctor: healthy project reports no problems", async () => {
    const root = makeTempDir("possum-doctor-healthy-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for healthy project, got: ${res.stderr}`);
      assert.ok(res.stdout.includes("No problems."), `should report no problems, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing shared folder and safe repair via --fix", async () => {
    const root = makeTempDir("possum-doctor-missing-hub-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const beforeCfg = readConfig(root);

      // Delete shared folder
      removeDir(`${root}/.agents`);

      // Read-only doctor should report error (exit 1)
      const res1 = await runCli(["doctor"], { cwd: root, env });
      assert.notStrictEqual(res1.code, 0, `doctor should exit non-zero when hub missing`);
      assert.ok(res1.stdout.includes("shared folder missing"), `should report missing hub, got: ${res1.stdout}`);

      // doctor --fix should repair
      const res2 = await runCli(["doctor", "--fix"], { cwd: root, env });
      assert.strictEqual(res2.code, 0, `doctor --fix should exit 0 after repair`);
      assertExists(`${root}/.agents`, "shared folder should be recreated");
      assertExists(`${root}/.agents/AGENTS.md`, "AGENTS.md should be recreated");

      // Config should not be modified
      assert.deepStrictEqual(readConfig(root), beforeCfg, "config should not change after --fix");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing AGENTS.md and safe repair via --fix", async () => {
    const root = makeTempDir("possum-doctor-missing-md-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const beforeCfg = readConfig(root);

      // Delete AGENTS.md from shared folder
      fs.rmSync(`${root}/.agents/AGENTS.md`);

      // Read-only doctor should report error
      const res1 = await runCli(["doctor"], { cwd: root, env });
      assert.notStrictEqual(res1.code, 0, `doctor should exit non-zero when AGENTS.md missing`);
      assert.ok(res1.stdout.includes("AGENTS.md missing"), `should report missing AGENTS.md, got: ${res1.stdout}`);

      // doctor --fix should repair
      const res2 = await runCli(["doctor", "--fix"], { cwd: root, env });
      assert.strictEqual(res2.code, 0, `doctor --fix should exit 0 after repair`);
      assertExists(`${root}/.agents/AGENTS.md`, "AGENTS.md should be recreated");

      // Config should not be modified
      assert.deepStrictEqual(readConfig(root), beforeCfg, "config should not change after --fix");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: broken agent symlink and safe repair via --fix", async () => {
    const root = makeTempDir("possum-doctor-broken-link-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const beforeCfg = readConfig(root);

      // Replace a symlink with a broken link
      const linkPath = `${root}/.claude/skills`;
      fs.unlinkSync(linkPath);
      fs.symlinkSync("/nonexistent/path", linkPath);

      // Read-only doctor should report error
      const res1 = await runCli(["doctor"], { cwd: root, env });
      assert.notStrictEqual(res1.code, 0, `doctor should exit non-zero with broken link`);
      assert.ok(res1.stdout.includes("broken link"), `should report broken link, got: ${res1.stdout}`);

      // doctor --fix should repair
      const res2 = await runCli(["doctor", "--fix"], { cwd: root, env });
      assert.strictEqual(res2.code, 0, `doctor --fix should exit 0 after repair`);
      assert.ok(fs.lstatSync(linkPath).isSymbolicLink(), "link should be recreated as symlink");
      assert.ok(fs.existsSync(linkPath), "link target should exist");

      // Config should not be modified
      assert.deepStrictEqual(readConfig(root), beforeCfg, "config should not change after --fix");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: real directory at managed path is preserved (not deleted)", async () => {
    const root = makeTempDir("possum-doctor-real-dir-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Replace the .claude/skills symlink with a real directory containing user content
      const linkPath = `${root}/.claude/skills`;
      fs.unlinkSync(linkPath);
      fs.mkdirSync(`${linkPath}/user-skill`, { recursive: true });
      fs.writeFileSync(`${linkPath}/user-skill/SKILL.md`, "---\nname: user-skill\ndescription: user skill\n---\n\nbody\n");

      const beforeSnapshot = snapshotDir(root);

      // Read-only doctor should not crash and should preserve the directory
      const res1 = await runCli(["doctor"], { cwd: root, env });
      assertExists(`${linkPath}/user-skill/SKILL.md`, "user directory should not be deleted by read-only doctor");

      // doctor --fix should NOT delete unmanaged real directories at managed paths
      const beforeCfg = readConfig(root);
      const res2 = await runCli(["doctor", "--fix"], { cwd: root, env });
      assertExists(`${linkPath}/user-skill/SKILL.md`, "user directory should survive --fix");

      // Config should not be modified
      assert.deepStrictEqual(readConfig(root), beforeCfg, "config should not change after --fix");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing tracked pack file is ERROR", async () => {
    const root = makeTempDir("possum-doctor-missing-pack-file-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Verify pack is tracked
      const cfg = readConfig(root);
      assert.ok(cfg.packs && cfg.packs.webapp, "webapp pack should be tracked");

      // Delete a tracked pack file
      fs.rmSync(`${root}/.agents/skills/frontend/SKILL.md`);

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `doctor should exit 1 when pack file is missing`);
      assert.ok(res.stdout.includes("tracked file"), `should report missing tracked file, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("ERROR"), `should report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: modified tracked pack file is WARN (not ERROR)", async () => {
    const root = makeTempDir("possum-doctor-modified-pack-file-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Modify a tracked pack file
      const frontendPath = `${root}/.agents/skills/frontend/SKILL.md`;
      const original = readFile(frontendPath);
      writeFile(frontendPath, original + "\n# Modified by user\n");

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for modified pack file (WARN only)`);
      assert.ok(res.stdout.includes("was modified"), `should report modified file, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("WARN"), `should report WARN, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should not report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing pack template is WARN", async () => {
    const root = makeTempDir("possum-doctor-missing-pack-template-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      // Manually add a pack reference that doesn't exist in templates
      const cfg = readConfig(root);
      cfg.packs["nonexistent-pack"] = { files: {} };
      fs.writeFileSync(`${root}/.possum-agent.json`, JSON.stringify(cfg, null, 2));

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for missing pack template (WARN only)`);
      assert.ok(res.stdout.includes("no longer available"), `should report missing pack template, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("WARN"), `should report WARN, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: malformed config JSON reports error and exits 1", async () => {
    const root = makeTempDir("possum-doctor-malformed-config-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Corrupt the config file
      fs.writeFileSync(`${root}/.possum-agent.json`, "{ not valid json ");

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, `doctor should exit non-zero for malformed config`);
      assert.ok(res.stderr.includes("JSON") || res.stderr.includes("Unexpected"), `should report JSON error, got: ${res.stderr}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing backup manifest is ERROR when backup data exists", async () => {
    const root = makeTempDir("possum-doctor-missing-manifest-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Create a backup dir with data but no manifest
      const bdir = `${root}/.possum-agent-backup/stamp1`;
      fs.mkdirSync(bdir, { recursive: true });
      fs.writeFileSync(`${bdir}/some-file.txt`, "backup data");

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `doctor should exit 1 when manifest missing with data`);
      assert.ok(res.stdout.includes("manifest missing"), `should report missing manifest, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("ERROR"), `should report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: invalid backup manifest JSON is ERROR", async () => {
    const root = makeTempDir("possum-doctor-invalid-manifest-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Create a backup dir with invalid manifest
      const bdir = `${root}/.possum-agent-backup/stamp1`;
      fs.mkdirSync(bdir, { recursive: true });
      fs.writeFileSync(`${bdir}/manifest.json`, "{ not valid json ");
      fs.writeFileSync(`${bdir}/some-file.txt`, "data");

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `doctor should exit 1 for invalid manifest JSON`);
      assert.ok(res.stdout.includes("not valid JSON"), `should report invalid JSON, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("ERROR"), `should report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: valid empty backup manifest is not an error", async () => {
    const root = makeTempDir("possum-doctor-valid-empty-manifest-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Create a backup dir with valid empty manifest
      const bdir = `${root}/.possum-agent-backup/stamp1`;
      fs.mkdirSync(bdir, { recursive: true });
      fs.writeFileSync(`${bdir}/manifest.json`, JSON.stringify({ items: [] }));

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for valid empty manifest`);
      assert.ok(res.stdout.includes("No problems."), `should report no problems, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: backup manifest references missing files is WARN", async () => {
    const root = makeTempDir("possum-doctor-missing-backup-file-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Create a backup dir with manifest referencing missing file
      const bdir = `${root}/.possum-agent-backup/stamp1`;
      fs.mkdirSync(bdir, { recursive: true });
      fs.writeFileSync(`${bdir}/manifest.json`, JSON.stringify({ items: ["AGENTS.md", "missing-file.txt"] }));

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for missing backup file (WARN only)`);
      assert.ok(res.stdout.includes("referenced in manifest but file is missing"), `should report missing backup file, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("WARN"), `should report WARN, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should not report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing index block when indexing enabled is WARN", async () => {
    const root = makeTempDir("possum-doctor-missing-index-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      // Remove the index block from AGENTS.md
      const mdPath = `${root}/.agents/AGENTS.md`;
      let content = readFile(mdPath);
      content = content.replace(/<!-- possum-agent:index:start -->[\s\S]*?<!-- possum-agent:index:end -->\n?/, "");
      writeFile(mdPath, content);

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor should exit 0 for missing index block (WARN only)`);
      assert.ok(res.stdout.includes("index block is missing"), `should report missing index block, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("WARN"), `should report WARN, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should not report ERROR, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: missing index block repaired by --fix", async () => {
    const root = makeTempDir("possum-doctor-repair-index-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=example"]);

      const mdPath = `${root}/.agents/AGENTS.md`;
      const beforeContent = readFile(mdPath);

      // Remove the index block
      let content = beforeContent;
      content = content.replace(/<!-- possum-agent:index:start -->[\s\S]*?<!-- possum-agent:index:end -->\n?/, "");
      writeFile(mdPath, content);

      // doctor --fix should repair
      const res = await runCli(["doctor", "--fix"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `doctor --fix should exit 0 after index repair`);

      // Index block should be restored
      const afterContent = readFile(mdPath);
      assert.ok(afterContent.includes("<!-- possum-agent:index:start -->"), "index block should be restored");
      assert.ok(afterContent.includes("example"), "example skill should be back in index");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: skill validation behavior is preserved", async () => {
    const root = makeTempDir("possum-doctor-skill-validation-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Create a skill with missing name
      fs.mkdirSync(`${root}/.agents/skills/bad-skill`, { recursive: true });
      writeFile(`${root}/.agents/skills/bad-skill/SKILL.md`, "---\ndescription: test\n---\n\nbody\n");

      const res = await runCli(["doctor"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, `doctor should exit non-zero for invalid skill`);
      assert.ok(res.stdout.includes("needs name and description"), `should report missing name, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("doctor: read-only mode makes no changes", async () => {
    const root = makeTempDir("possum-doctor-readonly-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env, ["--pack=webapp"]);

      const beforeSnapshot = snapshotDir(root);
      const beforeCfg = readConfig(root);

      const res = await runCli(["doctor"], { cwd: root, env });
      // May exit non-zero if there are pre-existing issues, but should not modify files
      assert.deepStrictEqual(snapshotDir(root), beforeSnapshot, "doctor read-only should not modify files");
      assert.deepStrictEqual(readConfig(root), beforeCfg, "doctor read-only should not modify config");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

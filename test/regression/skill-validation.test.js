"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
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
        try { snap[rel] = fs.readFileSync(p, "utf8"); } catch { snap[rel] = "<binary or unreadable>"; }
      } else if (st.isDirectory()) {
        walk(p);
      }
    }
  }
  walk(dir);
  return snap;
}

describe("skill validation", () => {
  test("validate: valid skill produces no errors", async () => {
    const root = makeTempDir("possum-validate-valid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/valid-skill/SKILL.md`, `---\nname: valid-skill\ndescription: A valid test skill.\n---\n\n# Valid Skill\n\nThis is a valid skill.\n`);

      const before = snapshotDir(root);
      const beforeCfg = readConfig(root);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 for valid skills, got: ${res.stderr}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("No errors."), `should report no errors, got: ${res.stdout}`);

      // No filesystem or config changes
      assert.deepStrictEqual(snapshotDir(root), before, "validate should not modify files");
      assert.deepStrictEqual(readConfig(root), beforeCfg, "validate should not modify config");
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: missing SKILL.md is an error", async () => {
    const root = makeTempDir("possum-validate-missing-md-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      fs.mkdirSync(`${root}/.agents/skills/empty-skill`, { recursive: true });

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 when SKILL.md is missing`);
      assert.ok(res.stdout.includes("has no SKILL.md"), `should report missing SKILL.md, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: missing name in front matter is an error", async () => {
    const root = makeTempDir("possum-validate-missing-name-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/missing-name/SKILL.md`, `---\ndescription: test\n---\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 when name is missing`);
      assert.ok(res.stdout.includes("name is missing"), `should report missing name, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: missing description in front matter is an error", async () => {
    const root = makeTempDir("possum-validate-missing-desc-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/missing-desc/SKILL.md`, `---\nname: test\n---\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 when description is missing`);
      assert.ok(res.stdout.includes("description is missing"), `should report missing description, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: header name differs from folder name is an error", async () => {
    const root = makeTempDir("possum-validate-mismatch-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/mismatch/SKILL.md`, `---\nname: other-name\ndescription: test\n---\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 on name/folder mismatch`);
      assert.ok(res.stdout.includes("differs from folder name"), `should report name mismatch, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: no front matter is a warning", async () => {
    const root = makeTempDir("possum-validate-no-fm-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/no-frontmatter/SKILL.md`, "# Just a body\n\nNo front matter here.\n");

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 when no front matter (warning only)`);
      assert.ok(res.stdout.includes("no front matter"), `should warn about no front matter, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: malformed front matter delimiters is an error", async () => {
    const root = makeTempDir("possum-validate-malformed-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Starts with --- but never closes
      writeFile(`${root}/.agents/skills/malformed/SKILL.md`, `---\nname: test\ndescription: test\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 for malformed front matter`);
      assert.ok(res.stdout.includes("malformed front matter"), `should report malformed front matter, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: empty body is a warning", async () => {
    const root = makeTempDir("possum-validate-empty-body-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/empty-body/SKILL.md`, `---\nname: empty-body\ndescription: test\n---\n\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 for empty body (warning only)`);
      assert.ok(res.stdout.includes("empty body"), `should warn about empty body, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: body exceeding 1500 words is a warning", async () => {
    const root = makeTempDir("possum-validate-long-body-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const manyWords = Array(2000).join("word ");
      writeFile(`${root}/.agents/skills/long-body/SKILL.md`, `---\nname: long-body\ndescription: test\n---\n\n# Long\n\n${manyWords}\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 for long body (warning only)`);
      assert.ok(res.stdout.includes("words"), `should warn about long body, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: description exceeding 200 characters is a warning", async () => {
    const root = makeTempDir("possum-validate-long-desc-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      const longDesc = "x".repeat(250);
      writeFile(`${root}/.agents/skills/long-desc/SKILL.md`, `---\nname: long-desc\ndescription: ${longDesc}\n---\n\n# Long Desc\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 for long description (warning only)`);
      assert.ok(res.stdout.includes("characters"), `should warn about long description, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: unknown metadata is a warning only, not an error", async () => {
    const root = makeTempDir("possum-validate-unknown-field-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      writeFile(`${root}/.agents/skills/unknown-field/SKILL.md`, `---\nname: unknown-field\ndescription: test\nauthor: someone\nversion: 1\n---\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should exit 0 for unknown metadata (warning only)`);
      assert.ok(res.stdout.includes("unknown metadata field"), `should warn about unknown fields, got: ${res.stdout}`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: multiple skills with mixed results", async () => {
    const root = makeTempDir("possum-validate-mixed-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      await initProject(root, env);

      // Valid skill
      writeFile(`${root}/.agents/skills/good-skill/SKILL.md`, `---\nname: good-skill\ndescription: A good skill.\n---\n\n# Good\n\nbody\n`);
      // Invalid: missing name
      writeFile(`${root}/.agents/skills/bad-skill/SKILL.md`, `---\ndescription: bad\n---\n\nbody\n`);
      // Invalid: missing SKILL.md
      fs.mkdirSync(`${root}/.agents/skills/no-md-skill`, { recursive: true });

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 when any skill has errors`);
      assert.ok(res.stdout.includes("bad-skill"), `should mention bad-skill`);
      assert.ok(res.stdout.includes("no-md-skill"), `should mention no-md-skill`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("validate: global skills when layers are enabled", async () => {
    const root = makeTempDir("possum-validate-global-");
    const globalDir = makeTempDir("possum-global-");
    const env = { ...process.env, HOME: makeTempDir("possum-home-"), POSSUM_AGENT_GLOBAL: globalDir };
    const cleanupEnv = () => {
      cleanup(root);
      cleanup(globalDir);
    };
    try {
      await initProject(root, env, ["--layers"]);

      // Add a valid global skill
      writeFile(`${globalDir}/skills/global-skill/SKILL.md`, `---\nname: global-skill\ndescription: A global skill.\n---\n\n# Global\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `validate should pass with valid global skill`);
      assert.ok(!res.stdout.includes("ERROR"), `should have no ERROR lines, got: ${res.stdout}`);
    } finally {
      cleanupEnv();
    }
  });

  test("validate: invalid global skill is detected when layers enabled", async () => {
    const root = makeTempDir("possum-validate-global-bad-");
    const globalDir = makeTempDir("possum-global-bad-");
    const env = { ...process.env, HOME: makeTempDir("possum-home-"), POSSUM_AGENT_GLOBAL: globalDir };
    const cleanupEnv = () => {
      cleanup(root);
      cleanup(globalDir);
    };
    try {
      await initProject(root, env, ["--layers"]);

      // Add an invalid global skill (name mismatch)
      writeFile(`${globalDir}/skills/global-skill/SKILL.md`, `---\nname: wrong-name\ndescription: test\n---\n\nbody\n`);

      const res = await runCli(["validate"], { cwd: root, env });
      assert.strictEqual(res.code, 1, `validate should exit 1 for invalid global skill`);
      assert.ok(res.stdout.includes("global skills"), `should mention global skills, got: ${res.stdout}`);
      assert.ok(res.stdout.includes("differs from folder name"), `should report name mismatch, got: ${res.stdout}`);
    } finally {
      cleanupEnv();
    }
  });

  test("validate: not initialized returns error", async () => {
    const root = makeTempDir("possum-validate-not-init-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      // Do not run init
      const res = await runCli(["validate"], { cwd: root, env });
      assert.notStrictEqual(res.code, 0, `validate should fail when not initialized`);
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

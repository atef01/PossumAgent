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
  listDir,
  cleanup,
} = require("../helpers/fs.js");

const BASE_ARGS = ["--agents=claude", "--share=skills", "--no-layers", "--link", "--yes"];

function skillContent(name) {
  return `---\nname: ${name}\ndescription: A test skill.\n---\n\n# ${name}\n\nTest skill body.\n`;
}

describe("conflict resolution", () => {
  test("keep policy preserves existing shared content", async () => {
    const root = makeTempDir("possum-conflict-keep-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const sharedSkill = `${root}/.agents/skills/example/SKILL.md`;
      const originalShared = readFile(sharedSkill);

      const srcRoot = makeTempDir("possum-conflict-src-");
      writeFile(`${srcRoot}/skills/example/SKILL.md`, skillContent("example-conflicting"));
      try {
        const res = await runCli(
          ["import", `${srcRoot}/skills`, "--as=skills", "--on-conflict=keep", "--yes"],
          { cwd: root, env }
        );
        assert.strictEqual(res.code, 0, `import keep failed: ${res.stderr}`);

        assertFileContent(sharedSkill, originalShared, "shared skill should be unchanged under keep policy");
      } finally {
        cleanup(srcRoot);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("rename policy preserves both versions", async () => {
    const root = makeTempDir("possum-conflict-rename-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const sharedSkill = `${root}/.agents/skills/example/SKILL.md`;
      const originalShared = readFile(sharedSkill);

      const srcRoot = makeTempDir("possum-conflict-src-");
      writeFile(`${srcRoot}/skills/example/SKILL.md`, skillContent("example-conflicting"));
      try {
        const res = await runCli(
          ["import", `${srcRoot}/skills`, "--as=skills", "--on-conflict=rename", "--yes"],
          { cwd: root, env }
        );
        assert.strictEqual(res.code, 0, `import rename failed: ${res.stderr}`);

        assertFileContent(sharedSkill, originalShared, "original shared skill should be preserved");
        assertExists(
          `${root}/.agents/skills/example-from-import/SKILL.md`,
          "renamed copy should exist"
        );
      } finally {
        cleanup(srcRoot);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("overwrite policy replaces destination intentionally", async () => {
    const root = makeTempDir("possum-conflict-overwrite-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const srcRoot = makeTempDir("possum-conflict-src-");
      const newContent = skillContent("example-conflicting");
      writeFile(`${srcRoot}/skills/example/SKILL.md`, newContent);
      try {
        const res = await runCli(
          ["import", `${srcRoot}/skills`, "--as=skills", "--on-conflict=overwrite", "--yes"],
          { cwd: root, env }
        );
        assert.strictEqual(res.code, 0, `import overwrite failed: ${res.stderr}`);

        assertFileContent(`${root}/.agents/skills/example/SKILL.md`, newContent, "shared skill should be overwritten");
      } finally {
        cleanup(srcRoot);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });

  test("invalid conflict policy is rejected", async () => {
    const root = makeTempDir("possum-conflict-invalid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      const initRes = await runCli(["init", ...BASE_ARGS, "--pack=example"], {
        cwd: root,
        env,
      });
      assert.strictEqual(initRes.code, 0, `init failed: ${initRes.stderr}`);

      const srcRoot = makeTempDir("possum-conflict-src-");
      writeFile(`${srcRoot}/skills/example/SKILL.md`, skillContent("example-conflicting"));
      try {
        const res = await runCli(
          ["import", `${srcRoot}/skills`, "--as=skills", "--on-conflict=bogus", "--yes"],
          { cwd: root, env }
        );
        assert.notStrictEqual(res.code, 0, "invalid conflict policy should produce non-zero exit");
        assert.ok(
          res.stderr.includes("on-conflict") || res.stderr.includes("keep"),
          `stderr should mention valid policies, got: ${res.stderr}`
        );
      } finally {
        cleanup(srcRoot);
      }
    } finally {
      cleanup(root);
      cleanupEnv();
    }
  });
});

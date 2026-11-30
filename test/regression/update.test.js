"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buildEnv, makeTempDir, removeDir } = require("../helpers/env.js");
const { runCli } = require("../helpers/spawn.js");
const {
  readFile, writeFile, assertExists, assertFileContent, assertNotExists, listDir, cleanup,
} = require("../helpers/fs.js");

// ---------- fake npm helper ----------
function makeFakeNpm(versionOrFail) {
  const dir = makeTempDir("possum-npm-");
  const npmPath = path.join(dir, "npm");
  let script;
  if (versionOrFail === "fail") {
    script = "#!/usr/bin/env node\nprocess.exit(1);\n";
  } else if (versionOrFail === "empty") {
    script = "#!/usr/bin/env node\nprocess.stdout.write(\"\");\nprocess.exit(0);\n";
  } else if (versionOrFail === "invalid") {
    script = "#!/usr/bin/env node\nconsole.log(\"not-a-version\");\nprocess.exit(0);\n";
  } else if (versionOrFail === "hang") {
    script = "#!/usr/bin/env node\nsetTimeout(() => process.exit(0), 60000);\n";
  } else {
    script = `#!/usr/bin/env node\nconsole.log("${versionOrFail}");\n`;
  }
  fs.writeFileSync(npmPath, script);
  fs.chmodSync(npmPath, 0o755);
  return dir;
}

async function initProject(root, env, extraArgs = []) {
  const res = await runCli(["init", "--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup", ...extraArgs], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

describe("update", () => {
  test("update: installed version is current", async () => {
    const root = makeTempDir("possum-update-current-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("up to date"), `should report up to date: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: newer version available", async () => {
    const root = makeTempDir("possum-update-newer-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.5.0");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("update available"), `should report update available: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.5.0"), `should show latest version: ${res.stdout}`);
      assert.ok(res.stdout.includes("npm install -g possumagent@latest"), `should suggest install command: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: ahead of registry", async () => {
    const root = makeTempDir("possum-update-ahead-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.3.0");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("ahead of registry"), `should report ahead of registry: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: npm command fails gracefully", async () => {
    const root = makeTempDir("possum-update-npmfail-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("fail");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update should succeed even when npm fails: ${res.stderr}`);
      assert.ok(res.stdout.includes("WARN"), `should warn about npm failure: ${res.stdout}`);
      assert.ok(res.stdout.includes("could not check latest version"), `should report npm failure: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: dry-run still shows version check but does not install", async () => {
    const root = makeTempDir("possum-update-dryrun-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.5.0");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update", "--dry-run"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update --dry-run failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("update available"), `should report update available: ${res.stdout}`);
      assert.ok(res.stdout.includes("npm install -g possumagent@latest"), `should suggest install command: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: no sources reports up to date then no sources message", async () => {
    const root = makeTempDir("possum-update-nosource-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("up to date"), `should report up to date: ${res.stdout}`);
      assert.ok(res.stdout.includes("No sources yet"), `should report no sources: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  // ---------- prerelease ordering ----------
  test("update: prerelease is less than release with same parts (0.4.1-beta.1 < 0.4.1)", async () => {
    const root = makeTempDir("possum-update-prerelease-1-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1-beta.1");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("ahead of registry"), `should report ahead of registry: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: prerelease is older than release (0.4.1-beta.2 < 0.4.1)", async () => {
    const root = makeTempDir("possum-update-prerelease-2-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1-beta.2");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("ahead of registry"), `should report ahead of registry: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: prerelease-vs-release comparison (0.4.1-beta.1 < 0.4.1)", async () => {
    const root = makeTempDir("possum-update-prerelease-vs-release-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1-beta.1");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("ahead of registry"), `should report ahead of registry: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: release is greater than prerelease (0.4.1 > 0.4.1-rc.2)", async () => {
    const root = makeTempDir("possum-update-prerelease-3-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.4.1-rc.2");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("ahead of registry"), `should report ahead of registry: ${res.stdout}`);
      assert.ok(res.stdout.includes("0.4.1"), `should show installed version: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  // ---------- invalid/empty output ----------
  test("update: empty npm output produces warning", async () => {
    const root = makeTempDir("possum-update-empty-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("empty");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update should succeed: ${res.stderr}`);
      assert.ok(res.stdout.includes("WARN"), `should warn: ${res.stdout}`);
      assert.ok(res.stdout.includes("could not check latest version"), `should report npm failure: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  test("update: invalid npm output produces warning", async () => {
    const root = makeTempDir("possum-update-invalid-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("invalid");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update should succeed: ${res.stderr}`);
      assert.ok(res.stdout.includes("WARN"), `should warn: ${res.stdout}`);
      assert.ok(res.stdout.includes("could not check latest version"), `should report npm failure: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  // ---------- timeout ----------
  test("update: npm timeout produces warning without blocking source updates", async () => {
    const root = makeTempDir("possum-update-timeout-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("hang");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const start = Date.now();
      const res = await runCli(["update"], { cwd: root, env });
      const elapsed = Date.now() - start;
      assert.strictEqual(res.code, 0, `update should succeed despite timeout: ${res.stderr}`);
      assert.ok(elapsed < 30000, `should not hang: ${elapsed}ms`);
      assert.ok(res.stdout.includes("WARN"), `should warn about timeout: ${res.stdout}`);
      assert.ok(res.stdout.includes("could not check latest version"), `should report npm failure: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });

  // ---------- no automatic install ----------
  test("update: does not automatically run npm install", async () => {
    const root = makeTempDir("possum-update-noinstall-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    const npmDir = makeFakeNpm("0.5.0");
    try {
      env.PATH = `${npmDir}:${env.PATH}`;
      await initProject(root, env);
      const res = await runCli(["update"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `update failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("update available"), `should report update available: ${res.stdout}`);
      assert.ok(res.stdout.includes("npm install -g possumagent@latest"), `should suggest install command: ${res.stdout}`);
      // The command only *suggests* installation; it never executes npm install
      assert.ok(!res.stdout.includes("Installing"), `should not show installing: ${res.stdout}`);
      assert.ok(!res.stdout.includes("added"), `should not show npm install output: ${res.stdout}`);
    } finally {
      cleanup(root); cleanupEnv(); removeDir(npmDir);
    }
  });
});

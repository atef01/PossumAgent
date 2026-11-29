"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function makeTempDir(prefix = "possum-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

function buildEnv(extra = {}) {
  const homeDir = makeTempDir("possum-home-");
  const globalDir = makeTempDir("possum-global-");
  const env = { ...process.env, ...extra, HOME: homeDir, POSSUM_AGENT_GLOBAL: globalDir };
  const cleanup = () => {
    removeDir(homeDir);
    removeDir(globalDir);
  };
  return { env, cleanup, homeDir, globalDir };
}

module.exports = { makeTempDir, removeDir, buildEnv };

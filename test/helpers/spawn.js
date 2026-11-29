"use strict";

const { spawn } = require("child_process");

const CLI_PATH = require("path").resolve(__dirname, "..", "..", "bin", "cli.js");

function runCli(args, options = {}) {
  const {
    cwd = process.cwd(),
    env = process.env,
    timeout = 30000,
    input,
  } = options;

  return new Promise((resolve, reject) => {
    const proc = spawn("node", [CLI_PATH, ...args], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill("SIGTERM");
      } catch {
        // best effort
      }
      resolve({
        code: null,
        stdout,
        stderr: stderr + "\n[TIMEOUT] process exceeded " + timeout + "ms",
      });
    }, timeout);

    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));

    proc.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve({ code: code === null ? -1 : code, stdout, stderr });
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    if (input) {
      proc.stdin.write(input);
      proc.stdin.end();
    } else {
      proc.stdin.end();
    }
  });
}

module.exports = { runCli, CLI_PATH };

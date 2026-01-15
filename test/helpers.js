const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

async function run(cmd, args, opts = {}) {
  const { cwd, timeoutMs = 600000 } = opts;
  const res = await execFileAsync(cmd, args, { cwd, timeout: timeoutMs });
  return { stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

async function dockerCompose(args) {
  // Uses `docker compose ...` (v2)
  return await run("docker", ["compose", ...args], { cwd: process.cwd(), timeoutMs: 600000 });
}

async function sleep(ms) {
  return await new Promise((r) => setTimeout(r, ms));
}

module.exports = { dockerCompose, sleep };


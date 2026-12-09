import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const projectRoot = path.resolve(frontendDir, "..");
const backendDir = path.join(projectRoot, "backend");

const HOST = "127.0.0.1";
const BACKEND_PORT = 8000;
const VOICE_PORT = 8001;

function isPortOpen(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

function resolveVenvPython(venvDir, fallback = "python") {
  const candidates =
    process.platform === "win32"
      ? [path.join(venvDir, "Scripts", "python.exe"), fallback]
      : [path.join(venvDir, "bin", "python"), "python3", fallback];

  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate) || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

function prefixStream(stream, prefix, target) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.length > 0) {
        target.write(`${prefix} ${line}\n`);
      }
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
    }
  });
}

function killProcessTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

async function waitForPort(child, host, port, maxWaitMs) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    if (await isPortOpen(host, port)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function startUvicornService({
  name,
  prefix,
  host,
  port,
  cwd,
  pythonExe,
  appTarget,
  reload = false,
  waitMs = 10000,
  onUnexpectedExit,
}) {
  if (await isPortOpen(host, port)) {
    console.log(`[hospiq-dev] ${name} already listening at http://${host}:${port}; reusing existing instance.`);
    return null;
  }

  console.log(`[hospiq-dev] Starting ${name} (${pythonExe}) on port ${port}...`);
  const args = ["-m", "uvicorn", appTarget, "--host", host, "--port", String(port)];
  if (reload) args.push("--reload");

  const proc = spawn(pythonExe, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  });

  prefixStream(proc.stdout, prefix, process.stdout);
  prefixStream(proc.stderr, prefix, process.stderr);

  proc.on("exit", (code) => {
    onUnexpectedExit(code);
  });

  const ready = await waitForPort(proc, host, port, waitMs);
  if (ready) {
    console.log(`[hospiq-dev] ${name} ready at http://${host}:${port}`);
  } else if (proc.exitCode === null) {
    console.warn(`[hospiq-dev] ${name} is still initializing in background...`);
  }
  return proc;
}

async function main() {
  let backendProc = null;
  let voiceProc = null;
  let viteProc = null;
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (viteProc && viteProc.exitCode === null) {
      killProcessTree(viteProc);
    }
    if (voiceProc && voiceProc.exitCode === null) {
      console.log("[hospiq-dev] Stopping Whisper voice server...");
      killProcessTree(voiceProc);
    }
    if (backendProc && backendProc.exitCode === null) {
      console.log("[hospiq-dev] Stopping FastAPI backend...");
      killProcessTree(backendProc);
    }
    process.exit(exitCode);
  };

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  backendProc = await startUvicornService({
    name: "FastAPI backend",
    prefix: "[backend]",
    host: HOST,
    port: BACKEND_PORT,
    cwd: backendDir,
    pythonExe: resolveVenvPython(path.join(backendDir, "venv")),
    appTarget: "main:app",
    reload: true,
    waitMs: 10000,
    onUnexpectedExit: (code) => {
      if (!shuttingDown) {
        console.error(`[hospiq-dev] FastAPI backend exited unexpectedly (code ${code ?? "null"}).`);
        shutdown(code ?? 1);
      }
    },
  });

  const voiceServerPath = path.join(projectRoot, "voice_server.py");
  const voiceVenvDir = path.join(projectRoot, "voice_venv");
  if (fs.existsSync(voiceServerPath) && fs.existsSync(voiceVenvDir)) {
    voiceProc = await startUvicornService({
      name: "Whisper voice server",
      prefix: "[voice-server]",
      host: HOST,
      port: VOICE_PORT,
      cwd: projectRoot,
      pythonExe: resolveVenvPython(voiceVenvDir),
      appTarget: "voice_server:app",
      reload: false,
      waitMs: 15000,
      onUnexpectedExit: (code) => {
        if (!shuttingDown) {
          console.warn(
            `[hospiq-dev] Whisper voice server exited (code ${code ?? "null"}); Gemini fallback remains active.`
          );
        }
      },
    });
  } else {
    console.log("[hospiq-dev] voice_server.py or voice_venv not found; skipping port 8001.");
  }

  const viteBin = path.join(frontendDir, "node_modules", "vite", "bin", "vite.js");
  viteProc = spawn(process.execPath, [viteBin, ...process.argv.slice(2)], {
    cwd: frontendDir,
    stdio: "inherit",
  });

  viteProc.on("exit", (code) => {
    shutdown(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[hospiq-dev] Failed to launch dev environment:", err);
  process.exit(1);
});

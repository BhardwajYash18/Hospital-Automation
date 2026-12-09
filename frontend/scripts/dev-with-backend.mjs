import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const backendDir = path.resolve(frontendDir, "..", "backend");
const BACKEND_HOST = "127.0.0.1";
const BACKEND_PORT = 8000;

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

function resolveBackendPython() {
  const candidates =
    process.platform === "win32"
      ? [path.join(backendDir, "venv", "Scripts", "python.exe"), "python"]
      : [path.join(backendDir, "venv", "bin", "python"), "python3", "python"];

  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate) || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "python";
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

async function waitForBackend(child, maxWaitMs = 10000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      return false;
    }
    if (await isPortOpen(BACKEND_HOST, BACKEND_PORT)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  let backendProc = null;
  let viteProc = null;
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (viteProc && viteProc.exitCode === null) {
      killProcessTree(viteProc);
    }
    if (backendProc && backendProc.exitCode === null) {
      console.log("[hospiq-dev] Stopping FastAPI backend...");
      killProcessTree(backendProc);
    }
    process.exit(exitCode);
  };

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  const alreadyRunning = await isPortOpen(BACKEND_HOST, BACKEND_PORT);
  if (alreadyRunning) {
    console.log(
      `[hospiq-dev] Backend already listening at http://${BACKEND_HOST}:${BACKEND_PORT}; reusing existing instance.`
    );
  } else {
    const pythonExe = resolveBackendPython();
    console.log(`[hospiq-dev] Starting FastAPI backend (${pythonExe})...`);
    backendProc = spawn(
      pythonExe,
      ["-m", "uvicorn", "main:app", "--reload", "--host", BACKEND_HOST, "--port", String(BACKEND_PORT)],
      {
        cwd: backendDir,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    prefixStream(backendProc.stdout, "[backend]", process.stdout);
    prefixStream(backendProc.stderr, "[backend]", process.stderr);

    backendProc.on("exit", (code) => {
      if (!shuttingDown) {
        console.error(`[hospiq-dev] FastAPI backend exited unexpectedly (code ${code ?? "null"}).`);
        shutdown(code ?? 1);
      }
    });

    const ready = await waitForBackend(backendProc);
    if (ready) {
      console.log(`[hospiq-dev] FastAPI backend ready at http://${BACKEND_HOST}:${BACKEND_PORT}`);
    } else if (!shuttingDown) {
      console.warn("[hospiq-dev] Backend is still starting; launching Vite dev server...");
    }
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

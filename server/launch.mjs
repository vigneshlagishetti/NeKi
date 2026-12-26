import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (!process.env.NEKI_NO_DOTENV && existsSync(".env")) process.loadEnvFile(".env");
const port = Number(process.env.PORT || 3177);
const url = "http://127.0.0.1:" + port;

// Check before rebuilding dist or touching the running server's data.
async function running() {
  const options = { redirect: "error", signal: AbortSignal.timeout(2500) };
  try {
    const response = await fetch(url + "/api/health", options);
    if (response.ok) {
      const health = await response.json();
      if (health.ok && health.app === "nearbykiranam") return true;
      // Recognize the original demo server until its first restart.
      if (health.ok && !health.app && health.mode === "local demo") {
        const html = await (await fetch(url, options)).text();
        if (html.includes("<title>NeKi · Pooja Kiranam</title>")) return true;
      }
    }
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return false;
  }
  console.error("Cannot confirm a healthy NeKi server at " + url +
    ". Check the process using this port before restarting.");
  process.exit(1);
}

if (await running()) {
  console.log("NeKi is already running. Skipping startup.\nStore    " + url +
    "/\nMerchant " + url + "/merchant");
} else {
  if (process.argv.includes("--build")) {
    const build = spawnSync(process.execPath, [process.env.npm_execpath, "run", "build"], {
      stdio: "inherit",
    });
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
  await import("../build/server/main.js");
}

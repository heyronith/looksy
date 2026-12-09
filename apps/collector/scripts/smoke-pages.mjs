/**
 * Task 06.0d — CI smoke of the GitHub Pages build.
 * Build with GITHUB_PAGES=1, serve under /looksy/, Playwright + fake camera
 * from consent → positioning. Assert model loads (no mediapipe 404s) and
 * capture loop started.
 *
 * Env:
 *   SKIP_PAGES_BUILD=1 — reuse existing dist/ (CI can build in a prior step)
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const viteBin = path.join(appRoot, "node_modules", "vite", "bin", "vite.js");

const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}/looksy/`;
const PREVIEW_READY_MS = 45_000;
const CAPTURE_TIMEOUT_MS = 90_000;
const OVERALL_MS = 4 * 60_000;

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    console.log(`[smoke] $ ${cmd} ${args.join(" ")}`);
    const child = spawn(cmd, args, {
      cwd: appRoot,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d.toString();
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      out += d.toString();
      process.stderr.write(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

async function waitForUrl(url, timeoutMs) {
  const start = Date.now();
  let lastErr = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(2_000),
      });
      if (res.ok || res.status === 200) return;
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `Preview not ready at ${url} within ${timeoutMs}ms (${lastErr})`,
  );
}

async function main() {
  const overall = setTimeout(() => {
    console.error(`[smoke] overall timeout after ${OVERALL_MS}ms`);
    process.exit(1);
  }, OVERALL_MS);
  overall.unref?.();

  if (process.env.SKIP_PAGES_BUILD === "1") {
    console.log("[smoke] SKIP_PAGES_BUILD=1 — using existing dist/");
  } else {
    console.log("[smoke] Building Pages bundle (GITHUB_PAGES=1)…");
    await run("npm", ["run", "build"], { GITHUB_PAGES: "1" });
  }

  console.log("[smoke] Starting vite preview under /looksy/…");
  const preview = spawn(
    process.execPath,
    [viteBin, "preview", "--host", "127.0.0.1", "--port", String(PORT)],
    {
      cwd: appRoot,
      env: { ...process.env, GITHUB_PAGES: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let previewLog = "";
  preview.stdout.on("data", (d) => {
    const t = d.toString();
    previewLog += t;
    process.stdout.write(`[preview] ${t}`);
  });
  preview.stderr.on("data", (d) => {
    const t = d.toString();
    previewLog += t;
    process.stderr.write(`[preview] ${t}`);
  });

  const shutdown = () => {
    try {
      preview.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  };
  process.on("exit", shutdown);
  process.on("SIGINT", () => {
    shutdown();
    process.exit(130);
  });

  try {
    await waitForUrl(BASE, PREVIEW_READY_MS);
    console.log("[smoke] Preview ready");

    const { chromium } = require("playwright");
    const browser = await chromium.launch({
      headless: true,
      args: [
        "--disable-dev-shm-usage",
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    });
    const context = await browser.newContext({
      permissions: ["camera"],
    });
    const page = await context.newPage();
    const consoleLines = [];
    page.on("console", (msg) => {
      consoleLines.push(`[${msg.type()}] ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      consoleLines.push(`[pageerror] ${err.message}`);
    });

    const mediapipeResponses = [];
    const mediapipe404s = [];
    page.on("response", (res) => {
      const url = res.url();
      if (!url.includes("mediapipe")) return;
      const status = res.status();
      mediapipeResponses.push({ url, status });
      if (status === 404) mediapipe404s.push(url);
    });

    console.log(`[smoke] Navigating ${BASE}`);
    await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForSelector(".brand", { timeout: 15_000 });

    // Consent → code → session → fullscreen → card → position
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByPlaceholder("e.g. p017").fill("smoke");
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByRole("button", { name: "Enter fullscreen" }).click();

    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByTestId("position-screen").waitFor({ timeout: 15_000 });
    console.log("[smoke] On positioning screen — waiting for capture start");

    const errorEl = page.getByTestId("capture-error");
    try {
      await page.waitForFunction(
        () =>
          window.__LOOKSY_CAPTURE_STARTED === true ||
          (window.__LOOKSY_METERS &&
            typeof window.__LOOKSY_METERS.liveHz === "number"),
        { timeout: CAPTURE_TIMEOUT_MS },
      );
    } catch {
      const consoleTail = consoleLines.slice(-40).join("\n");
      if (await errorEl.isVisible().catch(() => false)) {
        const reason = await errorEl.innerText();
        throw new Error(
          `Capture failed on-screen: ${reason}\n--- console ---\n${consoleTail}\n--- preview ---\n${previewLog.slice(-2000)}`,
        );
      }
      throw new Error(
        `Capture did not start\n--- console ---\n${consoleTail}\n--- preview ---\n${previewLog.slice(-2000)}`,
      );
    }

    if (mediapipe404s.length) {
      throw new Error(
        `MediaPipe assets 404 under /looksy/:\n${mediapipe404s.join("\n")}`,
      );
    }

    const modelHit = mediapipeResponses.find((r) =>
      r.url.includes("face_landmarker.task"),
    );
    if (!modelHit) {
      throw new Error(
        "No network request for face_landmarker.task — model may not have loaded",
      );
    }
    if (modelHit.status < 200 || modelHit.status >= 300) {
      throw new Error(
        `face_landmarker.task returned ${modelHit.status}: ${modelHit.url}`,
      );
    }
    if (!modelHit.url.includes("/looksy/mediapipe/")) {
      throw new Error(`Model URL missing /looksy/ base: ${modelHit.url}`);
    }

    const startedFlag = await page.evaluate(
      () => window.__LOOKSY_CAPTURE_STARTED === true,
    );
    if (!startedFlag) {
      throw new Error("__LOOKSY_CAPTURE_STARTED was not set");
    }

    console.log("[smoke] OK — model loaded under /looksy/, capture started");
    console.log(`[smoke] model: ${modelHit.status} ${modelHit.url}`);
    console.log(
      `[smoke] mediapipe responses: ${mediapipeResponses.length} (0 × 404)`,
    );

    await browser.close();
  } finally {
    shutdown();
    clearTimeout(overall);
    await new Promise((r) => setTimeout(r, 300));
  }
}

main().catch((err) => {
  console.error("[smoke] FAILED:", err);
  process.exit(1);
});

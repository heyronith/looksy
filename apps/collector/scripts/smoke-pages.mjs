/**
 * Task 06.0d — CI smoke of the GitHub Pages build.
 * Build with GITHUB_PAGES=1, serve under /looksy/, Playwright + fake camera
 * from consent → positioning. Assert model loads (no mediapipe 404s) and
 * capture loop started.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}/looksy/`;
const PREVIEW_READY_MS = 60_000;
const CAPTURE_TIMEOUT_MS = 90_000;

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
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
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.ok || res.status === 200) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview not ready at ${url} within ${timeoutMs}ms`);
}

async function main() {
  console.log("[smoke] Building Pages bundle (GITHUB_PAGES=1)…");
  await run("npm", ["run", "build"], { GITHUB_PAGES: "1" });

  console.log("[smoke] Starting vite preview under /looksy/…");
  const preview = spawn(
    "npx",
    ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT)],
    {
      cwd: appRoot,
      env: { ...process.env, GITHUB_PAGES: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let previewLog = "";
  preview.stdout.on("data", (d) => {
    previewLog += d.toString();
  });
  preview.stderr.on("data", (d) => {
    previewLog += d.toString();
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

    const { chromium } = require("playwright");
    const browser = await chromium.launch({
      headless: true,
      args: [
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
    await page.goto(BASE, { waitUntil: "networkidle" });

    // Consent → code → session → fullscreen → card → position
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByPlaceholder("e.g. p017").fill("smoke");
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByRole("button", { name: "Enter fullscreen" }).click();

    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByTestId("position-screen").waitFor({ timeout: 15_000 });

    // Fail fast if the error panel appears with a model/path failure.
    const errorEl = page.getByTestId("capture-error");
    const captureStarted = await page
      .waitForFunction(
        () =>
          window.__LOOKSY_CAPTURE_STARTED === true ||
          (window.__LOOKSY_METERS &&
            typeof window.__LOOKSY_METERS.liveHz === "number"),
        { timeout: CAPTURE_TIMEOUT_MS },
      )
      .then(() => true)
      .catch(async () => {
        if (await errorEl.isVisible().catch(() => false)) {
          const reason = await errorEl.innerText();
          throw new Error(
            `Capture failed on-screen: ${reason}\n--- console ---\n${consoleLines.slice(-40).join("\n")}`,
          );
        }
        throw new Error(
          `Capture did not start\n--- console ---\n${consoleLines.slice(-40).join("\n")}`,
        );
      });

    if (!captureStarted) {
      throw new Error(
        "Capture loop did not start (no __LOOKSY_CAPTURE_STARTED / meters)",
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
      throw new Error(
        `Model URL missing /looksy/ base: ${modelHit.url}`,
      );
    }

    const startedFlag = await page.evaluate(
      () => window.__LOOKSY_CAPTURE_STARTED === true,
    );
    if (!startedFlag) {
      throw new Error("__LOOKSY_CAPTURE_STARTED was not set");
    }

    console.log("[smoke] OK — model loaded under /looksy/, capture started");
    console.log(
      `[smoke] model: ${modelHit.status} ${modelHit.url}`,
    );
    console.log(
      `[smoke] mediapipe responses: ${mediapipeResponses.length} (0 × 404)`,
    );

    await browser.close();
  } finally {
    shutdown();
    // Give preview a moment to exit
    await new Promise((r) => setTimeout(r, 300));
  }
}

main().catch((err) => {
  console.error("[smoke] FAILED:", err);
  process.exit(1);
});

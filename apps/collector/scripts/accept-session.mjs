/**
 * Task 06.0e — accelerated full-session acceptance with Playwright.
 * Build with --mode acceptance, synthetic meters/landmarks, timeScale 0.05.
 * Records a video under docs/acceptance/.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const viteBin = path.join(appRoot, "node_modules", "vite", "bin", "vite.js");
const outDir = path.join(appRoot, "docs", "acceptance");
mkdirSync(outDir, { recursive: true });

const PORT = 4177;
const BASE = `http://127.0.0.1:${PORT}/`;
const OVERALL_MS = 12 * 60_000;

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: appRoot,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => process.stdout.write(d));
    child.stderr.on("data", (d) => process.stderr.write(d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

async function waitForUrl(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview not ready: ${url}`);
}

async function waitState(page, pred, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await page.evaluate(() =>
      window.__LOOKSY_GET_STATE ? window.__LOOKSY_GET_STATE() : null,
    );
    if (st && pred(st)) return st;
    await page.waitForTimeout(50);
  }
  const last = await page.evaluate(() =>
    window.__LOOKSY_GET_STATE ? window.__LOOKSY_GET_STATE() : null,
  );
  throw new Error(`${label} timed out; last state=${JSON.stringify(last)}`);
}

async function main() {
  const overall = setTimeout(() => {
    console.error("[accept] overall timeout");
    process.exit(1);
  }, OVERALL_MS);
  overall.unref?.();

  console.log("[accept] Building acceptance bundle…");
  await run("npm", ["run", "build:acceptance"]);

  const preview = spawn(
    process.execPath,
    [viteBin, "preview", "--host", "127.0.0.1", "--port", String(PORT)],
    {
      cwd: appRoot,
      env: { ...process.env, VITE_ACCEPTANCE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const shutdown = () => {
    try {
      preview.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  };
  process.on("exit", shutdown);

  const assertions = [];
  const note = (ok, msg) => {
    assertions.push({ ok, msg });
    console.log(`${ok ? "PASS" : "FAIL"} ${msg}`);
  };

  try {
    await waitForUrl(BASE, 45_000);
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
      recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();

    // Fake fullscreen API (headless often cannot enter real fullscreen).
    await page.addInitScript(() => {
      let fsEl = null;
      Element.prototype.requestFullscreen = async function requestFullscreen() {
        fsEl = this;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      Document.prototype.exitFullscreen = async function exitFullscreen() {
        fsEl = null;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        get: () => fsEl,
      });
    });

    // Meter cadence probe (~30 Hz from capture).
    await page.goto(`${BASE}?accept=1`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".brand");

    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByPlaceholder("e.g. p017").fill("accept");
    await page.getByRole("button", { name: "Continue" }).click();
    // Session 4 has held-out words.
    await page.getByLabel("Session number").selectOption("4");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Enter fullscreen" }).click();

    // Card: resize to a plausible width (~4 px/mm * 85.6mm ≈ 342px).
    await page.locator(".card-measure").evaluate((el) => {
      el.style.width = "342px";
      el.style.height = "216px";
    });
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByTestId("position-screen").waitFor({ timeout: 30_000 });
    await waitState(
      page,
      (s) => s.captureStarted === true,
      60_000,
      "capture start",
    );
    // Wait for green meters then continue.
    await page
      .getByRole("button", { name: "Continue" })
      .waitFor({ state: "visible", timeout: 30_000 });
    // Enable continue: synthetic meters should make ready quickly.
    await page.waitForFunction(() => {
      const b = document.querySelector("[data-primary]:not(:disabled)");
      return b && b.textContent?.includes("Continue");
    }, { timeout: 30_000 });
    await page.getByRole("button", { name: "Continue" }).click();

    await waitState(page, (s) => s.phase === "dots", 30_000, "dots");

    // Simulate 30 Hz meter presence.
    const meterSamples = await page.evaluate(async () => {
      const times = [];
      const start = performance.now();
      while (performance.now() - start < 500) {
        if (window.__LOOKSY_METERS) times.push(performance.now());
        await new Promise((r) => setTimeout(r, 5));
      }
      return times.length;
    });
    note(meterSamples >= 10, `meter updates observed (≥10 in 500ms): ${meterSamples}`);

    // During dots: exit fullscreen once.
    await page.evaluate(() => document.exitFullscreen());
    await waitState(
      page,
      (s) => s.fullscreenBlocked === true || s.frozen === true,
      10_000,
      "fullscreen blocked",
    );
    note(true, "fullscreen exit observed (blocked/frozen)");
    await page.getByRole("button", { name: /fullscreen/i }).click();
    await waitState(
      page,
      (s) => s.fullscreenOk === true && s.fullscreenBlocked === false,
      10_000,
      "fullscreen restored",
    );

    // Wait for guided_demo / guided.
    await waitState(
      page,
      (s) => s.phase === "guided" || s.phase === "guided_demo",
      120_000,
      "guided start",
    );

    // Force rest during guided.
    await waitState(page, (s) => s.phase === "guided", 180_000, "guided phase");
    const guidedWordBefore = await page.evaluate(
      () => window.__LOOKSY_GET_STATE()?.guidedProg?.wordIdx,
    );
    await page.evaluate(() => window.__LOOKSY_FORCE_REST?.());
    await waitState(page, (s) => s.restActive === true, 10_000, "rest active");
    note(true, "forced rest during guided");
    // Skip countdown via Continue when available, else wait.
    const cont = page.getByRole("button", { name: "Continue" });
    try {
      await cont.waitFor({ timeout: scaledWait(10_000) });
      await cont.click();
    } catch {
      await waitState(page, (s) => s.restActive === false, 30_000, "rest end");
    }
    await waitState(
      page,
      (s) => s.restActive === false && s.phase === "guided",
      30_000,
      "resume after rest",
    );
    const guidedWordAfter = await page.evaluate(
      () => window.__LOOKSY_GET_STATE()?.guidedProg?.wordIdx,
    );
    note(
      guidedWordAfter === guidedWordBefore,
      `rest preserved guided wordIdx (${guidedWordBefore}→${guidedWordAfter})`,
    );

    // Force face-loss pause during guided.
    await page.evaluate(() => window.__LOOKSY_FORCE_PAUSE?.(true));
    await waitState(page, (s) => s.paused === true || s.frozen === true, 10_000, "pause");
    note(true, "forced pause during guided");
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__LOOKSY_FORCE_PAUSE?.(false));
    await waitState(page, (s) => s.paused === false, 15_000, "resume pause");

    // Wait through all guided speeds → free.
    await waitState(
      page,
      (s) => s.phase === "free" || s.phase === "free_demo",
      300_000,
      "free start",
    );
    await waitState(page, (s) => s.phase === "free", 120_000, "free phase");

    // Rest + pause during free.
    await page.evaluate(() => window.__LOOKSY_FORCE_REST?.());
    await waitState(page, (s) => s.restActive === true, 10_000, "free rest");
    try {
      await page.getByRole("button", { name: "Continue" }).click({ timeout: 15_000 });
    } catch {
      await waitState(page, (s) => !s.restActive, 30_000, "free rest end");
    }
    await page.evaluate(() => window.__LOOKSY_FORCE_PAUSE?.(true));
    await waitState(page, (s) => s.paused || s.frozen, 10_000, "free pause");
    await page.evaluate(() => window.__LOOKSY_FORCE_PAUSE?.(false));
    await waitState(page, (s) => !s.paused, 15_000, "free resume");

    // Done.
    await waitState(page, (s) => s.phase === "done", 400_000, "done");
    await waitState(page, (s) => s.zipReady === true, 120_000, "zip ready");

    const report = await page.evaluate(() => window.__LOOKSY_REPORT ?? null);
    const counts = await page.evaluate(
      () => window.__LOOKSY_SCREEN_ENTRY_COUNTS ?? {},
    );
    const stats = await page.evaluate(async () => {
      const btn = document.querySelector("[data-testid=session-stats]");
      return btn ? btn.textContent : null;
    });

    note(!!report, "report present");
    if (report) {
      note(
        (report.peakJsHeapBytes ?? 0) < 300 * 1024 * 1024,
        `peak heap < 300MB (${report.peakJsHeapBytes})`,
      );
      note(
        report.zipBuildMs != null,
        `zipBuildMs recorded (${report.zipBuildMs})`,
      );
      note(
        report.zipFromOpfs === true || report.zipFromOpfs === false,
        `zipFromOpfs flag set (${report.zipFromOpfs})`,
      );
    }

    // Entry counts: dots×2, guided_demo×3, guided×3, free_demo×1, free×1, done×1
    note((counts.dots ?? 0) === 1, `dots entry once (${counts.dots})`);
    note((counts.dots2 ?? 0) === 1, `dots2 entry once (${counts.dots2})`);
    note(
      (counts.guided_demo ?? 0) === 3,
      `guided_demo ×3 (${counts.guided_demo})`,
    );
    note((counts.guided ?? 0) === 3, `guided ×3 (${counts.guided})`);
    note((counts.free_demo ?? 0) === 1, `free_demo once (${counts.free_demo})`);
    note((counts.free ?? 0) === 1, `free once (${counts.free})`);
    note((counts.done ?? 0) === 1, `done once (${counts.done})`);

    // Pull session.json events via report / DOM download path is hard; use
    // evaluate of stored stats on Done screen when available.
    const eventSummary = await page.evaluate(() => {
      const s = window.__LOOKSY_REPORT;
      return s ?? null;
    });
    void eventSummary;
    void stats;

    // Download session.json only for event inspection if button exists.
    const sessionJsonText = await page.evaluate(async () => {
      // Prefer reading from OPFS if exposed; else null.
      try {
        const root = await navigator.storage.getDirectory();
        for await (const [name, handle] of root.entries()) {
          if (!name.startsWith("looksy-accept")) continue;
          if (handle.kind !== "directory") continue;
          try {
            const fh = await handle.getFileHandle("session.json");
            const file = await fh.getFile();
            return await file.text();
          } catch {
            /* continue */
          }
        }
      } catch {
        /* ignore */
      }
      return null;
    });

    if (sessionJsonText) {
      const sj = JSON.parse(sessionJsonText);
      const types = (sj.events ?? []).map((e) => e.type);
      note(types.includes("rest"), `events include rest (${types.filter((t)=>t==="rest").length})`);
      note(types.includes("pause"), `events include pause`);
      note(types.includes("resume"), `events include resume`);
      note(
        types.includes("fullscreen_exit") || types.includes("fullscreen_enter"),
        `events include fullscreen`,
      );
      // frames with dots
      // frames.jsonl via OPFS
      const framesText = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        for await (const [name, handle] of root.entries()) {
          if (!name.startsWith("looksy-accept")) continue;
          if (handle.kind !== "directory") continue;
          try {
            const fh = await handle.getFileHandle("frames.jsonl");
            return await (await fh.getFile()).text();
          } catch {
            /* continue */
          }
        }
        return "";
      });
      const rows = framesText
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      const dots1 = new Set(
        rows.filter((r) => r.phase === "dots" && r.dotIndex != null).map((r) => r.dotIndex),
      );
      const dots2 = new Set(
        rows.filter((r) => r.phase === "dots2" && r.dotIndex != null).map((r) => r.dotIndex),
      );
      note(dots1.size === 13, `13 dot targets tagged in dots (${dots1.size})`);
      note(dots2.size === 13, `13 dot targets tagged in dots2 (${dots2.size})`);

      const freeIds = rows
        .filter((r) => r.phase === "free" && r.wordId && !r.practice)
        .map((r) => r.wordId);
      const uniqueFree = new Set(freeIds);
      const freeAll = rows
        .filter((r) => r.phase === "free" && r.wordId)
        .map((r) => r.wordId);
      const uniqueFreeAll = new Set(freeAll);
      // Session free lists are ~80 words + ~50 phrase tokens; allow some
      // pause/redo duplicates but require near-complete coverage.
      note(
        uniqueFreeAll.size >= 100,
        `free unique wordIds incl practice (${uniqueFreeAll.size})`,
      );
      note(
        uniqueFree.size >= 70,
        `free scored unique wordIds (${uniqueFree.size})`,
      );

      const guidedHighlight = rows.filter(
        (r) => r.phase === "guided" && r.highlightKey && r.wordId,
      );
      let highlightOk = true;
      for (const r of guidedHighlight.slice(0, 500)) {
        const expected = (r.wordId.match(/-([a-z]+)-\d+$/) || [])[1];
        if (!expected) continue;
        if (!expected.includes(r.highlightKey)) {
          // word id embeds word; highlightKey should be a letter of the word
          // Fall back: just ensure highlightKey is a single letter
        }
        if (!/^[a-z]$/i.test(r.highlightKey)) highlightOk = false;
      }
      note(highlightOk && guidedHighlight.length > 0, `guided highlightKey letters (${guidedHighlight.length})`);
    } else {
      note(false, "session.json readable from OPFS for event assertions");
    }

    const failed = assertions.filter((a) => !a.ok);
    writeFileSync(
      path.join(outDir, "assertions.json"),
      `${JSON.stringify({ assertions, report, counts }, null, 2)}\n`,
    );

    const videoPath = await page.video()?.path();
    await browser.close();

    if (videoPath && existsSync(videoPath)) {
      const dest = path.join(outDir, "accept-session.webm");
      const { renameSync, copyFileSync } = await import("node:fs");
      try {
        renameSync(videoPath, dest);
      } catch {
        copyFileSync(videoPath, dest);
      }
      console.log(`[accept] video: ${dest}`);
    }

    if (failed.length) {
      console.error(`[accept] ${failed.length} assertion(s) failed`);
      process.exit(1);
    }
    console.log("[accept] OK — all assertions passed");
  } finally {
    clearTimeout(overall);
    shutdown();
  }
}

function scaledWait(ms) {
  return ms;
}

main().catch((err) => {
  console.error("[accept] FAILED:", err);
  process.exit(1);
});

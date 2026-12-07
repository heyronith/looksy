import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appRoot, "../..");
const fixturesV1 = path.resolve(repoRoot, "fixtures/contracts/v1");

const host = process.env.TAURI_DEV_HOST;

function resolveGitSha(): string {
  try {
    const sha = execSync("git rev-parse --short HEAD", {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return sha || "unknown";
  } catch {
    return "unknown";
  }
}

const gitSha = resolveGitSha();

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    "import.meta.env.VITE_GIT_SHA": JSON.stringify(gitSha),
  },
  resolve: {
    alias: {
      "@looksy-fixtures": fixturesV1,
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    fs: {
      allow: [appRoot, fixturesV1],
    },
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // React Host identity tests use happy-dom via file pragma.
    environmentMatchGlobs: [
      ["**/EyeSwipeHost*.test.ts", "happy-dom"],
    ],
  },
});

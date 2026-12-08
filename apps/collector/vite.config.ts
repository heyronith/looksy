import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appRoot, "../..");
const pages = process.env.GITHUB_PAGES === "1";

function resolveGitSha(): string {
  try {
    return (
      execSync("git rev-parse --short HEAD", {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || "unknown"
    );
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  plugins: [react()],
  base: pages ? "/looksy/" : "/",
  clearScreen: false,
  define: {
    "import.meta.env.VITE_GIT_SHA": JSON.stringify(resolveGitSha()),
  },
  worker: {
    format: "es",
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    setupFiles: ["src/test/setup.ts"],
    environmentMatchGlobs: [
      ["**/App*.test.ts", "happy-dom"],
      ["**/*.test.tsx", "happy-dom"],
    ],
  },
});

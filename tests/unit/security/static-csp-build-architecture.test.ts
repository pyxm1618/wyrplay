import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

describe("static CSP build architecture", () => {
  it("builds Next.js once and prepares a traced runtime artifact before that build", () => {
    const source = read("scripts/build-with-csp-closure.ts");
    const builds = source.match(/next build --webpack/g) ?? [];
    expect(builds).toHaveLength(1);
    expect(source).toContain(".runtime/static-inline-hashes.json");
  });

  it("generates runtime hash artifacts without rewriting compiled TypeScript source", () => {
    const source = read("scripts/generate-static-csp-hashes.ts");
    expect(source).toContain(".runtime/static-inline-hashes.json");
    expect(source).toContain("fs.mkdirSync(path.dirname(runtimeJsonPath), { recursive: true })");
    expect(source).not.toContain("src/platform/security/static-inline-hashes.ts");
  });

  it("skips non-executable application/ld+json script blocks in both generator and verifier", () => {
    for (const file of [
      "scripts/generate-static-csp-hashes.ts",
      "scripts/verify-static-csp-hashes.ts",
    ]) {
      const source = read(file);
      expect(source).toContain("application\\/ld\\+json");
    }
  });

  it("does not let spoofed prefetch headers bypass document security policy", () => {
    const source = read("src/proxy.ts");
    expect(source).not.toContain("missing:");
  });

  it("loads static-page CSP hashes from the runtime artifact, logs production fallback, and blocks /test-bench subpaths", () => {
    const source = read("src/proxy.ts");
    expect(source).toContain(".runtime/static-inline-hashes.json");
    expect(source).toContain("STATIC_INLINE_HASHES");
    expect(source).toContain("console.error(");
    expect(source).toContain('pathname.startsWith("/test-bench/")');
  });
});

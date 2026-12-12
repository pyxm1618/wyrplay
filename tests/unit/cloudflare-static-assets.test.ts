import { accessSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const staticDirectories = [
  "home-art",
  "kids-art",
  "finder",
  "leaderboard-art",
  "leaderboard-fonts",
  "home-fonts",
  "play-art",
  "status-art",
  "account-art",
  "brand",
  "og",
] as const;

it("keeps dynamic requests worker-first while confirmed public asset directories are assets-first", () => {
  const wrangler = readFileSync("wrangler.jsonc", "utf8");
  expect(wrangler).toContain('"/*"');
  for (const directory of staticDirectories) {
    accessSync(`public/${directory}`);
    expect(wrangler).toContain(`"!/${directory}/*"`);
  }
  for (const dynamicException of ["!/api/*", "!/_next/image/*", "!/play*", "!/print*"]) {
    expect(wrangler).not.toContain(`"${dynamicException}"`);
  }
  expect(wrangler).toContain('"bucket_name": "wyrplay-next-cache"');
  expect(wrangler).toContain('"preview_bucket_name": "wyrplay-next-cache-preview"');
});

it("preserves specialized public-asset cache headers and baseline security headers without overriding Cloudflare MIME or ETag", () => {
  const headers = readFileSync("public/_headers", "utf8");
  const expectedRoutes = [
    "/_next/static/*",
    "/kids-art/optimized/*",
    "/home-art/*",
    "/home-fonts/*",
    "/finder/fonts/*",
    "/finder/assets/*",
    "/leaderboard-fonts/*",
    "/leaderboard-art/*",
    "/play-art/*",
    "/status-art/*",
    "/account-art/*",
    "/brand/*",
    "/og/*",
  ] as const;

  expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
  for (const route of expectedRoutes) {
    expect(headers).toContain(route);
  }

  const blocks = headers
    .trim()
    .split(/\n\n+/)
    .map((block) => block.trim());
  expect(blocks.length).toBeGreaterThanOrEqual(expectedRoutes.length);
  for (const block of blocks) {
    expect(block).toContain("Cache-Control:");
    expect(block).toContain("X-Content-Type-Options: nosniff");
    expect(block).toContain("Cross-Origin-Resource-Policy: same-site");
  }

  expect(headers).not.toMatch(/^\s*Content-Type:/m);
  expect(headers).not.toMatch(/^\s*ETag:/m);
});

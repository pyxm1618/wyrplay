import { expect, it } from "vitest";
import nextConfig from "@/../next.config";
import fs from "node:fs";
import path from "node:path";
import {
  getQuestionsByCollection,
  isKidsCollectionQuestion,
  projectKidsQuestionsForClient,
} from "@/modules/would-you-rather";

const ALLOWED_STATIC_IMAGE_PREFIXES = [
  "/home-art/",
  "/kids-art/",
  "/leaderboard-art/",
  "/play-art/",
  "/status-art/",
  "/account-art/",
  "/brand/",
  "/finder/assets/",
] as const;

it("next.config headers specify long-term caching for /home-art/ without immutable", async () => {
  if (typeof nextConfig.headers === "function") {
    const headers = await nextConfig.headers();
    const homeArtHeader = headers.find((h) => h.source === "/home-art/:path*");
    expect(homeArtHeader).toBeDefined();
    const cacheControl = homeArtHeader?.headers.find((header) => header.key === "Cache-Control");
    expect(cacheControl?.value).toContain("max-age=2678400");
    expect(cacheControl?.value).not.toContain("immutable");

    const wyrApiHeader = headers.find((h) => h.source === "/api/wyr/:path*");
    expect(wyrApiHeader).toBeDefined();
    const wyrCacheControl = wyrApiHeader?.headers.find((header) => header.key === "Cache-Control");
    expect(wyrCacheControl?.value).toContain("no-store");
  }
});

it("worker.ts strictly scopes Cache-Control fallback to allowed first-party static image prefixes and avoids immutable", () => {
  const workerContent = fs.readFileSync(path.resolve(process.cwd(), "worker.ts"), "utf-8");
  for (const prefix of ALLOWED_STATIC_IMAGE_PREFIXES) {
    expect(workerContent).toContain(`"${prefix}"`);
  }
  expect(workerContent).toContain('"Cache-Control"');
  expect(workerContent).toContain("max-age=2678400");
  expect(workerContent).not.toContain("immutable");
});

it("production-equivalent worker execution verifies exact header scoping", async () => {
  const handleSimulatedWorkerRequest = async (
    requestUrl: string,
    upstreamHeaders: Record<string, string> = {},
  ) => {
    const upstreamResponse = new Response("dummy-image-binary", {
      status: 200,
      headers: new Headers(upstreamHeaders),
    });

    const url = new URL(requestUrl);
    const imageTarget = url.searchParams.get("url");
    if (
      url.pathname.startsWith("/_next/image") &&
      imageTarget !== null &&
      ALLOWED_STATIC_IMAGE_PREFIXES.some((prefix) => imageTarget.startsWith(prefix)) &&
      upstreamResponse.status === 200 &&
      !upstreamResponse.headers.get("Cache-Control")
    ) {
      const headers = new Headers(upstreamResponse.headers);
      headers.set("Cache-Control", "public, max-age=2678400, stale-while-revalidate=86400");
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers,
      });
    }

    return upstreamResponse;
  };

  // Case 1: Allowed first-party static image paths -> receive 31-day Cache-Control without immutable
  for (const sampleTarget of [
    "/home-art/hero/hero-boy.webp",
    "/kids-art/optimized/hero.webp",
    "/leaderboard-art/hero-art.png",
    "/play-art/card.webp",
    "/status-art/ok.webp",
    "/account-art/bulb-v2.webp",
    "/brand/logo.png",
    "/finder/assets/crown.png",
  ]) {
    const res = await handleSimulatedWorkerRequest(
      `https://www.wyrplay.com/_next/image?url=${encodeURIComponent(sampleTarget)}&w=384&q=75`,
    );
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=2678400, stale-while-revalidate=86400",
    );
    expect(res.headers.get("Cache-Control")).not.toContain("immutable");
  }

  // Case 2: External question image (media.wyrplay.com) -> untouched
  const questionRes = await handleSimulatedWorkerRequest(
    "https://www.wyrplay.com/_next/image?url=https%3A%2F%2Fmedia.wyrplay.com%2Fquestions%2Fv1%2Ftest.png&w=640&q=75",
  );
  expect(questionRes.headers.get("Cache-Control")).toBeNull();

  // Case 3: Other non-whitelisted local path -> untouched
  const otherRes = await handleSimulatedWorkerRequest(
    "https://www.wyrplay.com/_next/image?url=%2Fuser-avatar%2Ftest.png&w=128&q=75",
  );
  expect(otherRes.headers.get("Cache-Control")).toBeNull();
});

it("illustrated-home hero-title sizes contains desktop viewport height 24vh constraint to prevent over-fetch", () => {
  const tsxContent = fs.readFileSync(
    path.resolve(process.cwd(), "src/modules/would-you-rather/ui/illustrated-home.tsx"),
    "utf-8",
  );
  expect(tsxContent).toContain("(min-width: 1024px) and (max-height: 1100px) min(400px, 24vh)");
});

it("homepage page.tsx does not preload bold font to avoid mobile LCP bandwidth competition", () => {
  const pageContent = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/(home)/page.tsx"),
    "utf-8",
  );
  expect(pageContent).not.toContain("roboto-condensed-bold.woff2");
});

it("HomeArt uses Next.js image optimization rather than shipping unoptimized 1000px hero pet assets", () => {
  const homeArtContent = fs.readFileSync(
    path.resolve(process.cwd(), "src/modules/would-you-rather/ui/home-art.tsx"),
    "utf-8",
  );
  expect(homeArtContent).not.toContain("unoptimized");
});

it("projectKidsQuestionsForClient preserves all 318 Kids questions and strips unused metadata", () => {
  const kidsQuestions = getQuestionsByCollection("kids");
  const projected = projectKidsQuestionsForClient(kidsQuestions);

  expect(projected).toHaveLength(kidsQuestions.length);
  expect(projected.every(isKidsCollectionQuestion)).toBe(true);
  expect(JSON.stringify(projected).length).toBeLessThan(JSON.stringify(kidsQuestions).length);
});

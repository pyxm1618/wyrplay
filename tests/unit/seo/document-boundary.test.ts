import { expect, it } from "vitest";
import { crossesDocumentBoundary } from "@/platform/advertising/adsense-routes";

it("uses document navigation across general AdSense, Kids TFAT, and ad-free policy boundaries", () => {
  // Crossing into or out of Kids TFAT always reloads the document
  for (const destination of [
    "/would-you-rather-questions-for-kids",
    "/would-you-rather-questions-for-kids#play",
  ]) {
    expect(crossesDocumentBoundary("/", destination)).toBe(true);
    expect(crossesDocumentBoundary("/find-questions", destination)).toBe(true);
  }
  expect(crossesDocumentBoundary("/would-you-rather-questions-for-kids", "/")).toBe(true);
  expect(crossesDocumentBoundary("/would-you-rather-questions-for-kids", "/find-questions")).toBe(
    true,
  );

  // Crossing between general AdSense routes and ad-free tool/utility routes reloads the document
  expect(crossesDocumentBoundary("/", "/find-questions")).toBe(true);
  expect(crossesDocumentBoundary("/", "/play")).toBe(true);
  expect(crossesDocumentBoundary("/find-questions", "/leaderboards")).toBe(true);
  expect(crossesDocumentBoundary("/print", "/leaderboards")).toBe(true);
  expect(crossesDocumentBoundary("/", "/privacy")).toBe(true);

  // Staying inside the same bucket keeps fast client-side SPA navigation
  expect(crossesDocumentBoundary("/find-questions", "/play")).toBe(false);
  expect(crossesDocumentBoundary("/find-questions", "/print")).toBe(false);
  expect(crossesDocumentBoundary("/play", "/print")).toBe(false);
  expect(crossesDocumentBoundary("/leaderboards", "/")).toBe(false);
  expect(crossesDocumentBoundary("/", "/#play")).toBe(false);
});

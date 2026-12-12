import { describe, expect, it } from "vitest";

import { legalConfig } from "@/config/legal.config";
import {
  crossesDocumentBoundary,
  isAdSenseRoute,
  isChildDirectedAdSenseRoute,
  isGeneralAdSenseRoute,
} from "@/platform/advertising/adsense-routes";
import { buildContentSecurityPolicy } from "@/platform/security/content-security-policy";

const generalEnabled = [
  "/",
  "/leaderboards",
  "/questions",
  "/funny-would-you-rather-questions",
  "/hard-would-you-rather-questions",
  "/would-you-rather-questions-for-friends",
  "/would-you-rather-questions-for-couples",
];
const kidsEnabled = ["/would-you-rather-questions-for-kids"];
const excluded = [
  "/find-questions",
  "/play",
  "/print",
  "/privacy",
  "/terms",
  "/acceptable-use",
  "/refund-policy",
  "/account-deletion",
  "/contact",
  "/sign-in",
  "/sign-up",
  "/account",
  "/account/settings",
  "/auth/callback",
  "/checkout/return",
  "/api/health/live",
  "/_next/test",
  "/missing",
  "/en",
  "/zh/questions",
  "/questions/child",
  "/questions/",
];

describe("AdSense activation boundary", () => {
  it.each(generalEnabled)("enables general Auto Ads on %s", (route) => {
    expect(isAdSenseRoute(route)).toBe(true);
    expect(isGeneralAdSenseRoute(route)).toBe(true);
    expect(isChildDirectedAdSenseRoute(route)).toBe(false);
  });

  it.each(kidsEnabled)("enables child-directed TFAT ad policy on %s", (route) => {
    expect(isAdSenseRoute(route)).toBe(true);
    expect(isChildDirectedAdSenseRoute(route)).toBe(true);
    expect(isGeneralAdSenseRoute(route)).toBe(false);
  });

  it.each(excluded)("excludes %s", (route) => {
    expect(isAdSenseRoute(route)).toBe(false);
    expect(isGeneralAdSenseRoute(route)).toBe(false);
    expect(isChildDirectedAdSenseRoute(route)).toBe(false);
  });

  it("enforces document boundary navigation between general AdSense, Kids TFAT, and ad-free tool/utility routes", () => {
    expect(crossesDocumentBoundary("/", "/would-you-rather-questions-for-kids")).toBe(true);
    expect(crossesDocumentBoundary("/would-you-rather-questions-for-kids", "/")).toBe(true);
    expect(crossesDocumentBoundary("/questions", "/would-you-rather-questions-for-kids")).toBe(
      true,
    );
    expect(crossesDocumentBoundary("/would-you-rather-questions-for-kids", "/find-questions")).toBe(
      true,
    );
    expect(crossesDocumentBoundary("/", "/find-questions")).toBe(true);
    expect(crossesDocumentBoundary("/", "/play")).toBe(true);
    expect(crossesDocumentBoundary("/leaderboards", "/play")).toBe(true);
    expect(crossesDocumentBoundary("/find-questions", "/leaderboards")).toBe(true);
    expect(crossesDocumentBoundary("/", "/privacy")).toBe(true);

    // Within same policy bucket stays SPA
    expect(crossesDocumentBoundary("/", "/leaderboards")).toBe(false);
    expect(crossesDocumentBoundary("/questions", "/funny-would-you-rather-questions")).toBe(false);
    expect(crossesDocumentBoundary("/find-questions", "/play")).toBe(false);
    expect(crossesDocumentBoundary("/find-questions", "/print")).toBe(false);
    expect(crossesDocumentBoundary("/play", "/print")).toBe(false);
  });

  it("uses nonce-based strict CSP only for the opt-in policy", () => {
    const baseline = {
      development: false,
      production: true,
      nonce: "test",
      analytics: { ga4: false, clarity: false },
      turnstile: false,
    };
    const original = buildContentSecurityPolicy(baseline);
    expect(buildContentSecurityPolicy({ ...baseline, adsense: false })).toBe(original);

    const advertising = buildContentSecurityPolicy({ ...baseline, adsense: true });
    expect(advertising).toContain(
      "script-src 'self' 'nonce-test' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:",
    );
    expect(advertising).toContain("connect-src 'self' https:");
    expect(advertising).toContain("frame-src 'self' https:");
    expect(advertising).toContain("base-uri 'none'");
    expect(advertising).not.toMatch(
      /googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
    );
    expect(advertising).not.toContain("*");
    expect(original).not.toMatch(
      /strict-dynamic|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
    );
  });

  it("rejects AdSense CSP without a per-request nonce", () => {
    expect(() =>
      buildContentSecurityPolicy({
        development: false,
        production: true,
        hashes: ["static-hash"],
        analytics: { ga4: false, clarity: false },
        turnstile: false,
        adsense: true,
      }),
    ).toThrow("AdSense strict CSP requires a nonce");
  });

  it("keeps AdSense and Kids TFAT disclosures accurate and consistent without contradictions", () => {
    const privacy = JSON.stringify(legalConfig.content.privacy);
    expect(privacy).not.toMatch(
      /preparing to use Google AdSense|AdSense ad serving is not currently|no advertisements are currently|does not serve Google AdSense advertising on the Kids collection/i,
    );
    for (const disclosure of [
      "Google AdSense",
      "cookies",
      "web beacons",
      "IP addresses",
      "https://adssettings.google.com",
      "https://policies.google.com/technologies/partner-sites",
      "Children's Privacy",
      "does not use Kids voting data for behavioral advertising or profiling",
      "excludes general Auto Ads",
      "child-directed, non-personalized Google AdSense ads",
      "TFAT / TFCD",
      "personalized advertising, remarketing, and third-party ad vendor tracking are not used for Kids",
    ])
      expect(privacy).toContain(disclosure);
  });
});

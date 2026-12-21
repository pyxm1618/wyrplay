import { describe, expect, it } from "vitest";

import { buildContentSecurityPolicy } from "@/platform/security/content-security-policy";

describe("buildContentSecurityPolicy", () => {
  it("allows only nonce-authorized inline scripts without unsafe-inline", () => {
    const csp = buildContentSecurityPolicy({
      nonce: "nonce-value",
      development: false,
      production: true,
      analytics: { ga4: false, clarity: false },
      turnstile: false,
    });

    const scriptDirective = csp.match(/(?:^|; )script-src ([^;]+)/)?.[1] ?? "";
    expect(scriptDirective).toContain("'self'");
    expect(scriptDirective).toContain("'nonce-nonce-value'");
    expect(scriptDirective).not.toContain("'unsafe-inline'");
    expect(scriptDirective).not.toContain("'unsafe-eval'");
    expect(csp).toContain("upgrade-insecure-requests");
    const imageDirective = csp.match(/(?:^|; )img-src ([^;]+)/)?.[1] ?? "";
    expect(imageDirective).toContain("https://startupfa.me");
    expect(imageDirective).toContain("https://www.betterlaunch.co");
    expect(imageDirective).toContain("https://shipstry.com");
    expect(imageDirective).toContain("https://statics.startupbase.io");
    expect(imageDirective).toContain("https://firstlook.tools");
    expect(imageDirective).toContain("https://twelve.tools");
    expect(imageDirective).toContain("https://www.codehype.ai");
    expect(imageDirective).toContain("https://www.founder.best");
    expect(imageDirective).toContain("https://assets.bestsky.tools");
    expect(imageDirective).toContain("https://launchkiwi.com");
    expect(imageDirective).toContain("https://saascubes.com");
    expect(imageDirective).toContain("https://launchbuck.com");
    expect(imageDirective).toContain("https://sumodir.com");
    expect(imageDirective).toContain("https://tooldirs.com");
    expect(imageDirective).toContain("https://hicyou.com");
    expect(imageDirective).toContain("https://smollaunch.com");
  });

  it("admits only enabled third-party analytics and Turnstile origins", () => {
    const csp = buildContentSecurityPolicy({
      nonce: "test-nonce",
      development: true,
      production: false,
      analytics: { ga4: true, clarity: true },
      turnstile: true,
    });

    expect(csp).toContain("https://www.googletagmanager.com");
    expect(csp).toContain("https://www.google-analytics.com");
    expect(csp).toContain("https://region1.google-analytics.com");
    expect(csp).toContain("https://www.clarity.ms");
    expect(csp).toContain("https://*.clarity.ms");
    for (const directive of ["script-src", "connect-src", "img-src"]) {
      const sources = csp.split("; ").find((part) => part.startsWith(`${directive} `));
      expect(sources).toContain("https://*.clarity.ms");
      if (directive !== "script-src") {
        expect(sources).toContain("https://c.bing.com");
        expect(sources).toContain("https://*.google-analytics.com");
        expect(sources).toContain("https://*.analytics.google.com");
      }
    }
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("omits GA4 wildcard endpoints when ga4 analytics is disabled", () => {
    const csp = buildContentSecurityPolicy({
      nonce: "test-nonce",
      development: false,
      production: true,
      analytics: { ga4: false, clarity: false },
      turnstile: false,
    });

    expect(csp).not.toContain("https://*.google-analytics.com");
    expect(csp).not.toContain("https://*.analytics.google.com");
  });
});

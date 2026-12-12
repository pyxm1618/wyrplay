import { expect, test } from "@playwright/test";

const siteCodeUrl =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2804737462866511";
const scriptSelector = `script[src="${siteCodeUrl}"]`;
const excluded = [
  "/questions",
  "/funny-would-you-rather-questions",
  "/hard-would-you-rather-questions",
  "/would-you-rather-questions-for-friends",
  "/would-you-rather-questions-for-couples",
  "/privacy",
  "/play",
  "/print",
  "/find-questions",
  "/does-not-exist",
];

test("/ loads the real AdSense site script under nonce-based strict CSP", async ({ page }) => {
  const violations: string[] = [];
  await page.exposeFunction("recordAdCspViolation", (message: string) => violations.push(message));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        window as unknown as { recordAdCspViolation: (message: string) => void }
      ).recordAdCspViolation(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });

  const loaded = page.waitForResponse((response) => response.url() === siteCodeUrl);
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);

  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toContain("'unsafe-inline'");
  expect(csp).toContain("'unsafe-eval'");
  expect(csp).toMatch(/script-src[^;]*'nonce-[^']+'/);
  expect(csp).not.toMatch(/googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/);

  expect((await loaded).status()).toBe(200);
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  await expect(page.locator(scriptSelector)).toHaveAttribute("async", "");
  await expect(page.locator(scriptSelector)).toHaveAttribute("crossorigin", "anonymous");
  expect(
    await page.locator(scriptSelector).evaluate((script: HTMLScriptElement) => script.nonce),
  ).not.toBe("");

  await page.waitForTimeout(2500);
  expect(violations).toEqual([]);
});

test("Kids stays ad-free with strict non-AdSense CSP and zero adsbygoogle requests", async ({
  page,
}) => {
  const siteCodeRequests: string[] = [];
  const violations: string[] = [];
  page.on("request", (request) => {
    if (request.url() === siteCodeUrl) siteCodeRequests.push(request.url());
  });
  await page.exposeFunction("recordAdCspViolationKids", (message: string) =>
    violations.push(message),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        window as unknown as { recordAdCspViolationKids: (message: string) => void }
      ).recordAdCspViolationKids(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });

  const response = await page.goto("/would-you-rather-questions-for-kids");
  expect(response?.status()).toBe(200);

  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).not.toMatch(
    /strict-dynamic|unsafe-eval|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
  );

  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
  await expect(page.locator("#creat-web-ga4, #creat-web-clarity")).toHaveCount(0);

  await page.waitForTimeout(1500);
  expect(siteCodeRequests).toEqual([]);
  expect(violations).toEqual([]);
});

test("navigating from AdSense / to Kids performs document navigation and does not carry ad context into Kids", async ({
  page,
}) => {
  const siteCodeRequestsAfterClick: string[] = [];
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.locator(scriptSelector)).toHaveCount(1);

  const documentRequests: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document" && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
    if (request.url() === siteCodeUrl) siteCodeRequestsAfterClick.push(request.url());
  });

  const [kidsResponse] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes("/would-you-rather-questions-for-kids") &&
        res.request().resourceType() === "document",
    ),
    page.locator('a[href="/would-you-rather-questions-for-kids"]').first().click(),
  ]);

  await page.waitForURL((url) => url.pathname === "/would-you-rather-questions-for-kids");
  expect(kidsResponse.status()).toBe(200);
  expect(documentRequests.length).toBeGreaterThanOrEqual(1);

  const csp = kidsResponse.headers()["content-security-policy"] ?? "";
  expect(csp).not.toMatch(
    /strict-dynamic|unsafe-eval|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
  );

  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
  await expect(page.locator("#creat-web-ga4, #creat-web-clarity")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(siteCodeRequestsAfterClick).toEqual([]);
});

for (const route of excluded) {
  test(`${route} does not actively load the AdSense site script or expand CSP`, async ({
    page,
  }) => {
    const siteCodeRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url() === siteCodeUrl) siteCodeRequests.push(request.url());
    });

    const response = await page.goto(route);
    expect(response?.status()).toBe(route === "/does-not-exist" ? 404 : 200);
    expect(response?.headers()["content-security-policy"]).not.toMatch(
      /strict-dynamic|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
    );
    if (route !== "/does-not-exist") await expect(page.locator("main").first()).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(page.locator(scriptSelector)).toHaveCount(0);
    await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
    expect(siteCodeRequests).toEqual([]);
  });
}

test("navigating from static /questions to Kids performs document navigation with ad-free strict CSP", async ({
  page,
}) => {
  const violations: string[] = [];
  await page.exposeFunction("recordQuestionsToKidsCspViolation", (message: string) =>
    violations.push(message),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        window as unknown as { recordQuestionsToKidsCspViolation: (message: string) => void }
      ).recordQuestionsToKidsCspViolation(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });

  const response = await page.goto("/questions");
  expect(response?.status()).toBe(200);
  await expect(page.locator(scriptSelector)).toHaveCount(0);

  const documentRequests: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document" && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
  });

  const [kidsResponse] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes("/would-you-rather-questions-for-kids") &&
        res.request().resourceType() === "document",
    ),
    page.locator('a[href="/would-you-rather-questions-for-kids"]').first().click(),
  ]);

  await page.waitForURL((url) => url.pathname === "/would-you-rather-questions-for-kids");
  expect(kidsResponse.status()).toBe(200);
  expect(documentRequests.length).toBeGreaterThanOrEqual(1);

  const csp = kidsResponse.headers()["content-security-policy"] ?? "";
  expect(csp).not.toMatch(
    /strict-dynamic|unsafe-eval|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
  );

  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator("#creat-web-ga4, #creat-web-clarity")).toHaveCount(0);

  await page.waitForTimeout(1500);
  expect(violations).toEqual([]);
});

test("other internal navigations remain SPA-based without document reload", async ({ page }) => {
  await page.goto("/questions");

  const documentRequests: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document" && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
  });

  await page.locator('a[href="/funny-would-you-rather-questions"]').first().click();
  await page.waitForURL((url) => url.pathname === "/funny-would-you-rather-questions");

  expect(documentRequests).toEqual([]);
});

test("AdSense site code gates ad serving on Advertising consent via pauseAdRequests", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  // Without consent signal, AdSense ad serving must be paused (fail-closed)
  await expect
    .poll(
      async () =>
        await page.evaluate(
          () =>
            (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
        ),
    )
    .toBe(1);

  // When Advertising consent signal is granted by official CMP
  await page.evaluate(() => {
    window.googlefc = window.googlefc || {};
    window.googlefc.ConsentModePurposeStatusEnum = {
      UNKNOWN: 0,
      GRANTED: 1,
      DENIED: 2,
      NOT_APPLICABLE: 3,
      NOT_CONFIGURED: 4,
    };
    window.googlefc.getGoogleConsentModeValues = () => ({
      adStoragePurposeConsentStatus: 1,
      adUserDataPurposeConsentStatus: 1,
      adPersonalizationPurposeConsentStatus: 1,
      analyticsStoragePurposeConsentStatus: 2,
    });
    const queue = (window.googlefc.callbackQueue = window.googlefc.callbackQueue || []);
    for (const item of queue) {
      if (item && typeof item === "object" && "CONSENT_MODE_DATA_READY" in item) {
        (item as { CONSENT_MODE_DATA_READY: () => void }).CONSENT_MODE_DATA_READY();
      }
    }
  });

  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(0);

  // When Advertising consent is withdrawn
  await page.evaluate(() => {
    window.googlefc!.getGoogleConsentModeValues = () => ({
      adStoragePurposeConsentStatus: 2,
      adUserDataPurposeConsentStatus: 2,
      adPersonalizationPurposeConsentStatus: 2,
      analyticsStoragePurposeConsentStatus: 2,
    });
    const queue = window.googlefc!.callbackQueue as Array<{
      CONSENT_MODE_DATA_READY?: () => void;
    }>;
    for (const item of queue) {
      item?.CONSENT_MODE_DATA_READY?.();
    }
  });

  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(1);
});

test("Kids stays ad-free even if CMP consent values are mocked in the browser", async ({
  page,
}) => {
  const siteCodeRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url() === siteCodeUrl) siteCodeRequests.push(request.url());
  });

  await page.goto("/would-you-rather-questions-for-kids");
  await expect(page.locator(scriptSelector)).toHaveCount(0);

  await page.evaluate(() => {
    window.googlefc = window.googlefc || {};
    window.googlefc.ConsentModePurposeStatusEnum = {
      UNKNOWN: 0,
      GRANTED: 1,
      DENIED: 2,
      NOT_APPLICABLE: 3,
      NOT_CONFIGURED: 4,
    };
    window.googlefc.getGoogleConsentModeValues = () => ({
      adStoragePurposeConsentStatus: 1,
      adUserDataPurposeConsentStatus: 1,
      adPersonalizationPurposeConsentStatus: 1,
      analyticsStoragePurposeConsentStatus: 2,
    });
    const queue = (window.googlefc.callbackQueue = window.googlefc.callbackQueue || []);
    for (const item of queue) {
      if (item && typeof item === "object" && "CONSENT_MODE_DATA_READY" in item) {
        (item as { CONSENT_MODE_DATA_READY: () => void }).CONSENT_MODE_DATA_READY();
      }
    }
  });

  await page.waitForTimeout(1000);
  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
  await expect(page.locator("#creat-web-ga4, #creat-web-clarity")).toHaveCount(0);
  expect(siteCodeRequests).toEqual([]);
});

test("AdSense pauseAdRequests accurately reflects all Consent Mode purpose states (GRANTED, NOT_APPLICABLE, NOT_CONFIGURED, DENIED, UNKNOWN)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  // Default fail-closed: pauseAdRequests = 1
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(1);

  const updateConsent = async (values: {
    adStorage: number;
    adUserData: number;
    adPersonalization: number;
    analyticsStorage: number;
  }) => {
    await page.evaluate((v) => {
      window.googlefc = window.googlefc || {};
      window.googlefc.ConsentModePurposeStatusEnum = {
        UNKNOWN: 0,
        GRANTED: 1,
        DENIED: 2,
        NOT_APPLICABLE: 3,
        NOT_CONFIGURED: 4,
      };
      window.googlefc.getGoogleConsentModeValues = () => ({
        adStoragePurposeConsentStatus: v.adStorage,
        adUserDataPurposeConsentStatus: v.adUserData,
        adPersonalizationPurposeConsentStatus: v.adPersonalization,
        analyticsStoragePurposeConsentStatus: v.analyticsStorage,
      });
      const queue = (window.googlefc.callbackQueue = window.googlefc.callbackQueue || []);
      for (const item of queue) {
        if (item && typeof item === "object" && "CONSENT_MODE_DATA_READY" in item) {
          (item as { CONSENT_MODE_DATA_READY: () => void }).CONSENT_MODE_DATA_READY();
        }
      }
    }, values);
  };

  const getPauseState = () =>
    page.evaluate(
      () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
    );

  // 1. all GRANTED -> allow (pause = 0)
  await updateConsent({ adStorage: 1, adUserData: 1, adPersonalization: 1, analyticsStorage: 1 });
  await expect.poll(getPauseState).toBe(0);

  // 2. all NOT_APPLICABLE -> allow (pause = 0)
  await updateConsent({ adStorage: 3, adUserData: 3, adPersonalization: 3, analyticsStorage: 3 });
  await expect.poll(getPauseState).toBe(0);

  // 3. relevant NOT_CONFIGURED -> allow (pause = 0)
  await updateConsent({ adStorage: 1, adUserData: 4, adPersonalization: 4, analyticsStorage: 2 });
  await expect.poll(getPauseState).toBe(0);

  // 4. any DENIED -> deny (pause = 1)
  await updateConsent({ adStorage: 1, adUserData: 2, adPersonalization: 1, analyticsStorage: 1 });
  await expect.poll(getPauseState).toBe(1);

  // 5. any UNKNOWN -> deny (pause = 1)
  await updateConsent({ adStorage: 1, adUserData: 1, adPersonalization: 0, analyticsStorage: 1 });
  await expect.poll(getPauseState).toBe(1);
});

test("spoofed prefetch headers do not bypass document security headers", async ({ request }) => {
  for (const path of ["/", "/questions", "/would-you-rather-questions-for-kids"]) {
    const response = await request.get(path, {
      headers: { "next-router-prefetch": "1", purpose: "prefetch" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(response.headers()["content-security-policy"]).toContain("object-src 'none'");
  }
});

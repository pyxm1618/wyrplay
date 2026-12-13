import { expect, test } from "@playwright/test";

const siteCodeUrl =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2804737462866511";
const cmpScriptUrl = "https://fundingchoicesmessages.google.com/i/pub-2804737462866511?ers=1";
const scriptSelector = `script[src="${siteCodeUrl}"]`;
const cmpScriptSelector = `script[src="${cmpScriptUrl}"]`;

const generalAdSenseRoutes = [
  "/",
  "/leaderboards",
  "/questions",
  "/funny-would-you-rather-questions",
  "/hard-would-you-rather-questions",
  "/would-you-rather-questions-for-friends",
  "/would-you-rather-questions-for-couples",
];

const excluded = [
  "/find-questions",
  "/play",
  "/print",
  "/privacy",
  "/terms",
  "/contact",
  "/does-not-exist",
];

test("/ loads Google Funding Choices CMP and AdSense site script under nonce-based strict CSP", async ({
  page,
}) => {
  const violations: string[] = [];
  await page.exposeFunction("recordAdCspViolation", (message: string) => violations.push(message));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        window as unknown as { recordAdCspViolation: (message: string) => void }
      ).recordAdCspViolation(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });

  const adLoaded = page.waitForResponse((response) => response.url() === siteCodeUrl);
  const cmpLoaded = page.waitForResponse((response) => response.url() === cmpScriptUrl);
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);

  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toContain("'unsafe-inline'");
  expect(csp).toContain("'unsafe-eval'");
  expect(csp).toMatch(/script-src[^;]*'nonce-[^']+'/);
  expect(csp).not.toMatch(/googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/);

  expect((await adLoaded).status()).toBe(200);
  expect((await cmpLoaded).status()).toBe(200);
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  await expect(page.locator(cmpScriptSelector)).toHaveCount(1);
  await expect(page.locator(scriptSelector)).toHaveAttribute("async", "");
  await expect(page.locator(scriptSelector)).toHaveAttribute("crossorigin", "anonymous");
  expect(
    await page.locator(scriptSelector).evaluate((script: HTMLScriptElement) => script.nonce),
  ).not.toBe("");
  expect(
    await page.locator(cmpScriptSelector).evaluate((script: HTMLScriptElement) => script.nonce),
  ).not.toBe("");

  await page.waitForTimeout(2000);
  expect(violations).toEqual([]);
});

for (const route of generalAdSenseRoutes.filter((r) => r !== "/")) {
  test(`general-audience route ${route} loads CMP and AdSense under nonce-based CSP`, async ({
    page,
  }) => {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toMatch(/script-src[^;]*'nonce-[^']+'/);
    await expect(page.locator(scriptSelector)).toHaveCount(1);
    await expect(page.locator(cmpScriptSelector)).toHaveCount(1);
    await expect(page.locator("[data-kids-tfat-ad]")).toHaveCount(0);
  });
}

test("Kids serves only child-directed TFAT/TFCD manual ad slot with non-personalized lock and consent gate", async ({
  page,
}) => {
  const violations: string[] = [];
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
  expect(csp).toContain("'strict-dynamic'");
  expect(csp).toMatch(/script-src[^;]*'nonce-[^']+'/);

  await expect(page.locator(scriptSelector)).toHaveCount(1);
  await expect(page.locator(scriptSelector)).toHaveAttribute("data-tag-for-age-treatment", "1");
  await expect(page.locator(scriptSelector)).toHaveAttribute(
    "data-tag-for-child-directed-treatment",
    "1",
  );
  await expect(page.locator(cmpScriptSelector)).toHaveCount(1);

  const kidsIns = page.locator('[data-kids-tfat-ad="true"] ins.adsbygoogle');
  await expect(kidsIns).toHaveCount(1);
  await expect(kidsIns).toHaveAttribute("data-ad-client", "ca-pub-2804737462866511");
  await expect(kidsIns).toHaveAttribute("data-ad-slot", "4280860351");
  await expect(kidsIns).toHaveAttribute("data-tag-for-age-treatment", "1");
  await expect(kidsIns).toHaveAttribute("data-tag-for-child-directed-treatment", "1");

  // Default fail-closed before consent + child-directed non-personalized lock active
  await expect
    .poll(() =>
      page.evaluate(() => ({
        pause: (window as unknown as { __wyrplay_ad_pause_state?: number })
          .__wyrplay_ad_pause_state,
        childDirected: (window as unknown as { __wyrplay_ad_child_directed?: number })
          .__wyrplay_ad_child_directed,
      })),
    )
    .toEqual({ pause: 1, childDirected: 1 });

  await expect(page.locator("#creat-web-clarity")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(violations).toEqual([]);
});

test("navigating from general AdSense / to Kids performs full document navigation to isolate ad context", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.locator(scriptSelector)).toHaveCount(1);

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
  await expect(page.locator('[data-kids-tfat-ad="true"] ins.adsbygoogle')).toHaveAttribute(
    "data-tag-for-age-treatment",
    "1",
  );
  await expect(page.locator("#creat-web-clarity")).toHaveCount(0);
});

for (const route of excluded) {
  test(`${route} does not actively load AdSense/CMP scripts or expand CSP`, async ({ page }) => {
    const adRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url() === siteCodeUrl || request.url() === cmpScriptUrl) {
        adRequests.push(request.url());
      }
    });

    const response = await page.goto(route);
    expect(response?.status()).toBe(route === "/does-not-exist" ? 404 : 200);
    expect(response?.headers()["content-security-policy"]).not.toMatch(
      /strict-dynamic|googlesyndication|doubleclick|adtrafficquality|fundingchoicesmessages/,
    );
    if (route !== "/does-not-exist") await expect(page.locator("main").first()).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(page.locator(scriptSelector)).toHaveCount(0);
    await expect(page.locator(cmpScriptSelector)).toHaveCount(0);
    await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
    expect(adRequests).toEqual([]);
  });
}

test("general-to-general internal navigation remains SPA-based without document reload", async ({
  page,
}) => {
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

test("general AdSense <-> ad-free Finder/Play/Print transitions enforce full document boundary isolation (P1-02 & P2-01)", async ({
  page,
}) => {
  // 1. General AdSense (/) -> ad-free /find-questions must reload document and drop AdSense/CMP
  await page.goto("/");
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  const homeToFinderDocs: string[] = [];
  page.on("request", (req) => {
    if (req.resourceType() === "document" && req.frame() === page.mainFrame()) {
      homeToFinderDocs.push(req.url());
    }
  });
  await Promise.all([
    page.waitForURL(/\/find-questions(?:\?|$)/),
    page.locator('[data-site-header] a[href="/find-questions"]').first().click(),
  ]);
  expect(homeToFinderDocs.some((u) => u.includes("/find-questions"))).toBe(true);
  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator(cmpScriptSelector)).toHaveCount(0);
  await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);

  // 2. Ad-free /find-questions -> /leaderboards (general AdSense) must reload so AdSense/CMP boots with nonce
  const finderToLeaderboardDocs: string[] = [];
  page.on("request", (req) => {
    if (req.resourceType() === "document" && req.frame() === page.mainFrame()) {
      finderToLeaderboardDocs.push(req.url());
    }
  });
  await Promise.all([
    page.waitForURL(/\/leaderboards(?:\?|$)/),
    page.locator('[data-site-header] a[href="/leaderboards"]').first().click(),
  ]);
  expect(finderToLeaderboardDocs.some((u) => u.includes("/leaderboards"))).toBe(true);
  await expect(page.locator(scriptSelector)).toHaveCount(1);
  await expect(page.locator(cmpScriptSelector)).toHaveCount(1);

  // 3. General AdSense (/leaderboards) -> ad-free /play must reload and strip AdSense/CMP runtime
  const leaderboardToPlayDocs: string[] = [];
  page.on("request", (req) => {
    if (req.resourceType() === "document" && req.frame() === page.mainFrame()) {
      leaderboardToPlayDocs.push(req.url());
    }
  });
  await Promise.all([
    page.waitForURL(/\/play(?:\?|$)/),
    page.locator('a[href="/play"]').first().click(),
  ]);
  expect(leaderboardToPlayDocs.some((u) => u.includes("/play"))).toBe(true);
  await expect(page.locator(scriptSelector)).toHaveCount(0);
  await expect(page.locator(cmpScriptSelector)).toHaveCount(0);
  await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
});

test("Kids TFAT ad slot enforces full consent lifecycle, non-personalized lock, retry after push failure, and single-push guard (P2-02)", async ({
  page,
}) => {
  await page.route(siteCodeUrl, (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  await page.route(cmpScriptUrl, (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );

  await page.addInitScript(() => {
    let attempts = 0;
    let successfulPushes = 0;
    const queue = [] as unknown[] & {
      pauseAdRequests?: number;
      requestNonPersonalizedAds?: number;
    };
    const originalPush = queue.push.bind(queue);
    queue.push = (...args: unknown[]) => {
      attempts += 1;
      // Simulate transient first push failure to prove pushedRef does not brick retry
      if (attempts === 1) {
        throw new Error("Simulated transient adsbygoogle push error");
      }
      successfulPushes += 1;
      return originalPush(...args);
    };
    (window as unknown as { adsbygoogle: unknown }).adsbygoogle = queue;
    (
      window as unknown as { __kidsPushStats: () => { attempts: number; successfulPushes: number } }
    ).__kidsPushStats = () => ({ attempts, successfulPushes });
  });

  await page.goto("/would-you-rather-questions-for-kids");
  await expect(page.locator('[data-kids-tfat-ad="true"] ins.adsbygoogle')).toHaveCount(1);

  // 1. Pre-consent: paused, child-directed lock active, zero push attempts
  const preConsent = await page.evaluate(() => ({
    pause: (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
    childDirected: (window as unknown as { __wyrplay_ad_child_directed?: number })
      .__wyrplay_ad_child_directed,
    npa: (window as unknown as { adsbygoogle?: { requestNonPersonalizedAds?: number } }).adsbygoogle
      ?.requestNonPersonalizedAds,
    stats: (
      window as unknown as { __kidsPushStats: () => { attempts: number; successfulPushes: number } }
    ).__kidsPushStats(),
  }));
  expect(preConsent).toEqual({
    pause: 1,
    childDirected: 1,
    npa: 1,
    stats: { attempts: 0, successfulPushes: 0 },
  });

  const fireConsent = async (adStatus: number) => {
    await page.evaluate((status) => {
      window.googlefc = window.googlefc || {};
      window.googlefc.ConsentModePurposeStatusEnum = {
        UNKNOWN: 0,
        GRANTED: 1,
        DENIED: 2,
        NOT_APPLICABLE: 3,
        NOT_CONFIGURED: 4,
      };
      window.googlefc.getGoogleConsentModeValues = () => ({
        adStoragePurposeConsentStatus: status,
        adUserDataPurposeConsentStatus: status,
        adPersonalizationPurposeConsentStatus: status,
        analyticsStoragePurposeConsentStatus: 2,
      });
      const queue = (window.googlefc.callbackQueue = window.googlefc.callbackQueue || []);
      for (const item of queue) {
        if (item && typeof item === "object" && "CONSENT_MODE_DATA_READY" in item) {
          (item as { CONSENT_MODE_DATA_READY: () => void }).CONSENT_MODE_DATA_READY();
        }
      }
    }, adStatus);
  };

  // 2. First consent grant hits simulated push failure -> attempts=1, successfulPushes=0
  await fireConsent(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as {
            __kidsPushStats: () => { attempts: number; successfulPushes: number };
          }
        ).__kidsPushStats(),
      ),
    )
    .toEqual({ attempts: 1, successfulPushes: 0 });

  // 3. Consent withdraws then grants again -> retries cleanly and succeeds once
  await fireConsent(2);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(1);

  await fireConsent(3); // NOT_APPLICABLE
  await expect
    .poll(() =>
      page.evaluate(() => ({
        pause: (window as unknown as { __wyrplay_ad_pause_state?: number })
          .__wyrplay_ad_pause_state,
        npa: (window as unknown as { adsbygoogle?: { requestNonPersonalizedAds?: number } })
          .adsbygoogle?.requestNonPersonalizedAds,
        stats: (
          window as unknown as {
            __kidsPushStats: () => { attempts: number; successfulPushes: number };
          }
        ).__kidsPushStats(),
      })),
    )
    .toEqual({ pause: 0, npa: 1, stats: { attempts: 2, successfulPushes: 1 } });

  // 4. Subsequent consent revocation re-pauses without duplicate push
  await fireConsent(2);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(1);
  await fireConsent(1);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __wyrplay_ad_pause_state?: number }).__wyrplay_ad_pause_state,
      ),
    )
    .toBe(0);
  const finalStats = await page.evaluate(() =>
    (
      window as unknown as {
        __kidsPushStats: () => { attempts: number; successfulPushes: number };
      }
    ).__kidsPushStats(),
  );
  expect(finalStats).toEqual({ attempts: 2, successfulPushes: 1 });
  await expect(page.locator("#creat-web-clarity")).toHaveCount(0);
});

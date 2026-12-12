import { expect, test } from "@playwright/test";

const emptyStats = {
  hasVoted: false,
  selectedOption: null,
  votesA: 0,
  votesB: 0,
  total: 0,
  percentageA: 50,
  percentageB: 50,
};

test("Kids-collection questions enforce aggregate-only voting on homepage, while general questions support A to B switching", async ({
  page,
  context,
}) => {
  const kidsPosts: string[] = [];
  const generalPosts: string[] = [];
  const forbiddenGeneralForKids: string[] = [];

  await page.route("**/api/wyr/kids-vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
    } else {
      const { option } = route.request().postDataJSON() as { option: string };
      kidsPosts.push(option);
      await route.fulfill({
        json: {
          ...emptyStats,
          hasVoted: true,
          selectedOption: option,
          votesA: option === "A" ? 1 : 0,
          votesB: option === "B" ? 1 : 0,
          percentageA: option === "A" ? 100 : 0,
          percentageB: option === "B" ? 100 : 0,
          total: 1,
        },
      });
    }
  });
  await page.route("**/api/wyr/vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
    } else {
      const { questionId, option } = route.request().postDataJSON() as {
        questionId: string;
        option: string;
      };
      if (questionId === "wyr-000001") forbiddenGeneralForKids.push(questionId);
      generalPosts.push(option);
      await route.fulfill({
        json: {
          ...emptyStats,
          hasVoted: true,
          selectedOption: option,
          votesA: option === "A" ? 1 : 0,
          votesB: option === "B" ? 1 : 0,
          percentageA: option === "A" ? 100 : 0,
          percentageB: option === "B" ? 100 : 0,
          total: 1,
        },
      });
    }
  });

  // 1. Homepage first question (wyr-000001, Kids collection) must route to /api/wyr/kids-vote
  await page.goto("/");
  await expect(page.locator("[data-home-ready=true]")).toBeVisible();
  const choices = page.locator("#play .choice-card");
  await choices.nth(0).click();
  await expect(choices.nth(0)).toHaveAttribute("aria-pressed", "true");
  expect(kidsPosts).toEqual(["A"]);
  expect(forbiddenGeneralForKids).toEqual([]);
  expect((await context.cookies()).some((cookie) => cookie.name === "wyr_vid")).toBe(false);

  // 2. General non-Kids question (wyr-000059) uses /api/wyr/vote and permits changing A to B
  await page.goto("/play?set=59,60");
  const optionA = page.getByRole("button", { name: "Choose option A", exact: true });
  const optionB = page.getByRole("button", { name: "Choose option B", exact: true });
  await optionA.click();
  await expect(optionA).toHaveAttribute("aria-pressed", "true");
  await optionB.click();
  await expect(optionB).toHaveAttribute("aria-pressed", "true");
  expect(generalPosts).toEqual(["A", "B"]);
});

test("GET errors belong to the current question, retry works and switching clears the previous error", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/wyr/vote**", async (route) => {
    await route.fulfill(
      fail ? { status: 500, json: { error: "Unavailable" } } : { json: emptyStats },
    );
  });
  await page.goto("/play?set=59,60,61");
  const alert = page.locator("#play [role=alert]");
  await expect(alert).toContainText("Voting is unavailable");
  fail = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);
  fail = true;
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  await expect(alert).toContainText("Voting is unavailable");
  fail = false;
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  await expect(alert).toHaveCount(0);
});

test("a late POST error cannot leak into the next question", async ({ page }) => {
  let release: (() => void) | undefined;
  const posted = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finish: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/wyr/vote**", async (route) => {
    if (route.request().method() === "POST") {
      release?.();
      await wait;
      await route.fulfill({ status: 500, json: { error: "Late previous question failure" } });
    } else await route.fulfill({ json: emptyStats });
  });
  await page.goto("/play?set=59,60");
  const optionA = page.getByRole("button", { name: "Choose option A", exact: true });
  await expect(optionA).toBeVisible();
  await optionA.click();
  await posted;
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  finish?.();
  await expect(page.locator("#play [role=alert]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose option A", exact: true })).toBeEnabled();
});

test("Kids vote write-succeeded / stats-failed (503) locks double-voting and refreshes via GET only", async ({
  page,
}) => {
  const postSubmissions: string[] = [];
  let getCount = 0;

  await page.route("**/api/wyr/kids-vote**", async (route) => {
    if (route.request().method() === "GET") {
      getCount += 1;
      await route.fulfill({
        json:
          getCount === 1
            ? emptyStats
            : {
                ...emptyStats,
                votesA: 1,
                total: 1,
                percentageA: 100,
                percentageB: 0,
              },
      });
      return;
    }
    const payload = route.request().postDataJSON() as { submissionId?: string; option: string };
    postSubmissions.push(payload.submissionId ?? "");
    await route.fulfill({
      status: 503,
      json: {
        error: "Your vote was recorded, but updated results are temporarily unavailable.",
        code: "vote_recorded_stats_unavailable",
        voteRecorded: true,
        selectedOption: payload.option,
      },
    });
  });

  await page.goto("/would-you-rather-questions-for-kids");
  const firstChoice = page.locator("#play .kids-choice").first();
  await expect(firstChoice).toBeEnabled();
  await firstChoice.click();

  const alert = page.locator("#play [role=alert]");
  await expect(alert).toContainText("Your vote was recorded");
  await expect(page.locator("#play .kids-choice").nth(1)).toBeDisabled();

  await alert.getByRole("button", { name: "Refresh results" }).click();
  await expect(alert).toHaveCount(0);
  expect(postSubmissions).toHaveLength(1);
  expect(getCount).toBeGreaterThanOrEqual(2);
});

test("Kids vote 500 uncertain outcome retries with the exact same submissionId and 429 definite rejection allows fresh retry", async ({
  page,
}) => {
  const postPayloads: Array<{ option: string; submissionId?: string }> = [];
  let attempt = 0;

  await page.route("**/api/wyr/kids-vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
      return;
    }
    const payload = route.request().postDataJSON() as { option: string; submissionId?: string };
    postPayloads.push(payload);
    attempt += 1;
    if (attempt === 1) {
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "5" },
        json: { error: "Vote rate limit exceeded" },
      });
      return;
    }
    if (attempt === 2) {
      await route.fulfill({ status: 500, json: { error: "Transient server error" } });
      return;
    }
    await route.fulfill({
      json: {
        ...emptyStats,
        hasVoted: true,
        selectedOption: payload.option,
        votesB: 1,
        total: 1,
        percentageA: 0,
        percentageB: 100,
      },
    });
  });

  await page.goto("/would-you-rather-questions-for-kids");
  // Attempt 1: definite 429 rejection on A -> user can switch to B with a new submissionId
  await page.locator("#play .kids-choice").nth(0).click();
  const alert = page.locator("#play [role=alert]");
  await expect(alert).toContainText("wait 5 seconds");
  await expect(page.locator("#play .kids-choice").nth(1)).toBeEnabled();

  // Attempt 2: 500 uncertain outcome on B -> locks A, retry must reuse exact same submissionId
  await page.locator("#play .kids-choice").nth(1).click();
  await expect(alert).toContainText("Transient server error");
  await expect(page.locator("#play .kids-choice").nth(0)).toBeDisabled();

  // Attempt 3: Retry sends exact same submissionId and recovers
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);

  expect(postPayloads).toHaveLength(3);
  expect(postPayloads[0]?.submissionId).toBeTruthy();
  expect(postPayloads[1]?.submissionId).toBeTruthy();
  expect(postPayloads[1]?.submissionId).not.toBe(postPayloads[0]?.submissionId);
  expect(postPayloads[2]?.submissionId).toBe(postPayloads[1]?.submissionId);
  expect(postPayloads[2]?.option).toBe("B");
});

test("A2-01-R1: Kids uncertain 500 followed by 429 retry retains original submissionId and stays locked until recovery", async ({
  page,
}) => {
  const postPayloads: Array<{ option: string; submissionId?: string }> = [];
  let attempt = 0;

  await page.route("**/api/wyr/kids-vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
      return;
    }
    const payload = route.request().postDataJSON() as { option: string; submissionId?: string };
    postPayloads.push(payload);
    attempt += 1;
    if (attempt === 1) {
      await route.fulfill({ status: 500, json: { error: "Upstream timeout" } });
      return;
    }
    if (attempt === 2) {
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "3" },
        json: { error: "Vote rate limit exceeded" },
      });
      return;
    }
    if (attempt === 3) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      json: {
        ...emptyStats,
        hasVoted: true,
        selectedOption: payload.option,
        votesA: 1,
        total: 1,
        percentageA: 100,
        percentageB: 0,
      },
    });
  });

  await page.goto("/would-you-rather-questions-for-kids");
  // Attempt 1: 500 uncertain on A
  await page.locator("#play .kids-choice").nth(0).click();
  const alert = page.locator("#play [role=alert]");
  await expect(alert).toContainText("Upstream timeout");
  await expect(page.locator("#play .kids-choice").nth(1)).toBeDisabled();

  // Attempt 2: Retry gets 429 -> MUST stay uncertain (B stays disabled, submissionId retained)
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toContainText("wait 3 seconds");
  await expect(page.locator("#play .kids-choice").nth(1)).toBeDisabled();

  // Attempt 3: Retry hits network drop -> still retains same submissionId
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toContainText("Retry safely");
  await expect(page.locator("#play .kids-choice").nth(1)).toBeDisabled();

  // Attempt 4: Retry succeeds with the exact same submissionId across all 4 attempts
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);

  expect(postPayloads).toHaveLength(4);
  const firstId = postPayloads[0]?.submissionId;
  expect(firstId).toBeTruthy();
  for (const payload of postPayloads) {
    expect(payload.option).toBe("A");
    expect(payload.submissionId).toBe(firstId);
  }
});

test("A2-01-R2: general first-time cookieless uncertain vote blocks switching to B until recovered, then allows A->B switch", async ({
  page,
}) => {
  const postPayloads: Array<{ option: string; submissionId?: string }> = [];
  let attempt = 0;

  await page.route("**/api/wyr/vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
      return;
    }
    const payload = route.request().postDataJSON() as { option: string; submissionId?: string };
    postPayloads.push(payload);
    attempt += 1;
    if (attempt === 1) {
      await route.abort("failed");
      return;
    }
    if (attempt === 2) {
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "2" },
        json: { error: "Vote rate limit exceeded" },
      });
      return;
    }
    await route.fulfill({
      json: {
        ...emptyStats,
        hasVoted: true,
        selectedOption: payload.option,
        votesA: payload.option === "A" ? 1 : 0,
        votesB: payload.option === "B" ? 1 : 0,
        total: 1,
        percentageA: payload.option === "A" ? 100 : 0,
        percentageB: payload.option === "B" ? 100 : 0,
      },
    });
  });

  await page.goto("/play?set=59,60");
  const optionA = page.getByRole("button", { name: "Choose option A", exact: true });
  const optionB = page.getByRole("button", { name: "Choose option B", exact: true });
  const alert = page.locator("#play [role=alert]");

  // Attempt 1: network drop on A -> uncertain, B must be disabled (click & keyboard blocked)
  await optionA.click();
  await expect(alert).toContainText("Retry safely");
  await expect(optionB).toBeDisabled();
  await optionA.focus();
  await page.keyboard.press("b");
  expect(postPayloads).toHaveLength(1);

  // Attempt 2: Retry gets 429 -> still uncertain, B stays disabled, original submissionId preserved
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toContainText("wait 2 seconds");
  await expect(optionB).toBeDisabled();

  // Attempt 3: Retry recovers A with exact same submissionId
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);
  await expect(optionA).toHaveAttribute("aria-pressed", "true");
  await expect(optionB).toBeEnabled();

  // Attempt 4: After settlement, normal general-audience A->B switch succeeds
  await optionB.click();
  await expect(optionB).toHaveAttribute("aria-pressed", "true");

  expect(postPayloads).toHaveLength(4);
  expect(postPayloads[0]?.submissionId).toBeTruthy();
  expect(postPayloads[1]?.submissionId).toBe(postPayloads[0]?.submissionId);
  expect(postPayloads[2]?.submissionId).toBe(postPayloads[0]?.submissionId);
  expect(postPayloads[0]?.option).toBe("A");
  expect(postPayloads[1]?.option).toBe("A");
  expect(postPayloads[2]?.option).toBe("A");
  expect(postPayloads[3]?.option).toBe("B");
});

test("A2-01-R1: stale delayed response from previous question cannot clear or overwrite new question uncertain state", async ({
  page,
}) => {
  const postPayloads: Array<{ questionId: string; option: string; submissionId?: string }> = [];
  let releaseStaleFirstPost: () => void = () => {};
  const staleFirstPostGate = new Promise<void>((resolve) => {
    releaseStaleFirstPost = resolve;
  });
  let q60Attempts = 0;

  await page.route("**/api/wyr/vote**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: emptyStats });
      return;
    }
    const payload = route.request().postDataJSON() as {
      questionId: string;
      option: string;
      submissionId?: string;
    };
    postPayloads.push(payload);

    if (payload.questionId === "wyr-000059") {
      // Hold Q59's response until Q60 is already in uncertain state, then return a late 429
      await staleFirstPostGate;
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "9" },
        json: { error: "Stale Q59 429" },
      });
      return;
    }

    q60Attempts += 1;
    if (q60Attempts === 1) {
      await route.fulfill({ status: 500, json: { error: "Q60 transient 500" } });
      return;
    }

    await route.fulfill({
      json: {
        ...emptyStats,
        hasVoted: true,
        selectedOption: payload.option,
        votesB: 1,
        total: 1,
        percentageA: 0,
        percentageB: 100,
      },
    });
  });

  await page.goto("/play?set=59,60");
  const optionA = page.getByRole("button", { name: "Choose option A", exact: true });
  const optionB = page.getByRole("button", { name: "Choose option B", exact: true });
  const alert = page.locator("#play [role=alert]");

  // Start Q59 POST (remains in-flight) and immediately switch to Q60
  await optionA.click();
  await page.getByRole("button", { name: "Next question", exact: true }).click();
  await expect(optionB).toBeEnabled();

  // Trigger uncertain 500 on Q60 option B
  await optionB.click();
  await expect(alert).toContainText("Q60 transient 500");
  await expect(optionA).toBeDisabled();

  // Release the stale Q59 429 response and verify Q60's uncertain state & submissionId remain intact
  releaseStaleFirstPost();
  await expect(alert).toContainText("Q60 transient 500");
  await expect(optionA).toBeDisabled();

  // Retry Q60 -> must carry Q60's exact original submissionId and recover cleanly
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);
  await expect(optionB).toHaveAttribute("aria-pressed", "true");

  const q60Payloads = postPayloads.filter((p) => p.questionId === "wyr-000060");
  expect(q60Payloads).toHaveLength(2);
  expect(q60Payloads[0]?.submissionId).toBeTruthy();
  expect(q60Payloads[1]?.submissionId).toBe(q60Payloads[0]?.submissionId);
});

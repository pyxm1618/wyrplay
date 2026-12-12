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

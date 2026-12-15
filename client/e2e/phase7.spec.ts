import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR = path.resolve(
  "test-results/screenshots"
);

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.describe("MetroPulse Phase 7 Micro-Pooling & Fare Allocation E2E", () => {
  test("Two compatible passengers form a group, accept quote, verify solo vs shared fare & privacy, cancel cleanly, and admin audits holds", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const suffix = Date.now();
    const passAEmail = `p7.paxA.${suffix}@metropulse.test`;
    const passBEmail = `p7.paxB.${suffix}@metropulse.test`;
    const pass = "Phase7E2ePass#2026!";

    // 1. Register Passenger A & create pooling intent
    await page.goto("/register?role=passenger");
    await page.getByLabel(/Full name/i).fill("Asha Phase7 Commuter");
    await page.getByLabel(/Email address/i).fill(passAEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/passenger$/);

    await page.goto("/passenger/rides");
    await page.getByRole("tab", { name: /Shared Pooling/i }).click();
    await expect(
      page.getByText(/Shared Last-Mile Micro-Pooling & Fare Estimator/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Simulated Planning Only — No Live Driver Dispatch or Payment/i)
    ).toBeVisible();

    await page.getByRole("button", { name: /Create Planning Intent/i }).click();
    await expect(page.getByText(/My Pooling Plans & Solo Comparisons \(1\)/i)).toBeVisible();

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 2. Register Passenger B & create compatible intent from IDN -> trigger match & accept
    await page.goto("/register?role=passenger");
    await page.getByLabel(/Full name/i).fill("Rohan Phase7 Commuter");
    await page.getByLabel(/Email address/i).fill(passBEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/passenger$/);

    await page.goto("/passenger/rides");
    await page.getByRole("tab", { name: /Shared Pooling/i }).click();
    await page
      .getByLabel(/Destination Cluster \/ Landmark/i)
      .selectOption("hoodi_industrial");
    await page.getByRole("button", { name: /Create Planning Intent/i }).click();
    await expect(page.getByText(/My Pooling Plans & Solo Comparisons \(1\)/i)).toBeVisible();

    await page.getByRole("button", { name: /Find Shared Match/i }).click();
    await expect(
      page.getByText(/Shared Journey Proposals & Quote Consent \(1\)/i)
    ).toBeVisible();
    await expect(page.getByText(/Your Solo Est\. \(Fictional\)/i)).toBeVisible();

    // Passenger B accepts proposal (1/2 accepted -> pending_consent)
    await page.getByRole("button", { name: /Accept Shared Plan/i }).click();
    await expect(page.getByText(/Consent 1\/2 accepted/i)).toBeVisible();

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 3. Passenger A signs back in -> accepts exact quote -> Planning Group Ready
    await page.getByLabel(/Email address/i).fill(passAEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/passenger(\/rides)?$/);

    await page.goto("/passenger/rides");
    await page.getByRole("tab", { name: /Shared Pooling/i }).click();
    await expect(page.getByText(/Consent 1\/2 accepted/i)).toBeVisible();
    await page.getByRole("button", { name: /Accept Shared Plan/i }).click();
    await expect(
      page.getByText(/Planning Group Ready \(Phase 8 Handoff\)/i)
    ).toBeVisible();

    const axePax = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axePax.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase7-passenger-pooling-desktop.png"),
      fullPage: false,
    });

    // Mobile 390px overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    const paxOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(paxOverflow).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Cancel plan & verify hold/state release cleanly
    await page.getByRole("button", { name: /Cancel Plan/i }).click();
    await expect(page.getByText(/cancelled/i).first()).toBeVisible();

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 4. Admin Pooling Governance & Policy check (/admin/pooling)
    await page.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto("/admin/pooling");
    await expect(
      page.getByText(/REAL Operational Pooling LOCKED/i)
    ).toBeVisible();
    await page.getByRole("button", { name: /Reconcile Expired Holds/i }).click();
    await expect(page.getByText(/Reconciliation complete:/i)).toBeVisible();

    const axeAdmin = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeAdmin.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase7-admin-pooling-desktop.png"),
      fullPage: false,
    });

    expect(consoleErrors).toEqual([]);
  });
});

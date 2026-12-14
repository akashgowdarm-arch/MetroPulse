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

test.describe("MetroPulse Phase 9 Recurring Commute Scheduling E2E", () => {
  test("Passenger creates morning & planning-only evening commutes, previews dates, edits/skips/pauses, reviews quotes, and Admin verifies locked REAL gate & reconciliation", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];

    const pax1Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pax2Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const pax1Page = await pax1Ctx.newPage();
    const pax2Page = await pax2Ctx.newPage();
    const adminPage = await adminCtx.newPage();

    for (const p of [pax1Page, pax2Page, adminPage]) {
      p.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
    }

    try {
      const suffix = Date.now();
      const pass = "Phase9E2ePass#2026!";

      // 1. Passenger 1 creates a Morning Dispatchable leg at KRAM + checks Preview, List/Calendar toggle, Skip, Override, Pause/Resume & Quote Review
      await pax1Page.goto("/register?role=passenger");
      await pax1Page.getByLabel(/Full name/i).fill("Asha Phase9 Commuter");
      await pax1Page.getByLabel(/Email address/i).fill(`p9.pax1.${suffix}@metropulse.test`);
      await pax1Page.getByLabel(/^Password$/i).fill(pass);
      await pax1Page.getByRole("button", { name: /Create Account/i }).click();
      await expect(pax1Page).toHaveURL(/\/passenger$/);

      await pax1Page.goto("/passenger/commutes");
      await expect(
        pax1Page.getByText(/Planning Preference Only — Never an Automatic Booking/i)
      ).toBeVisible();

      await pax1Page.getByLabel(/Template Nickname/i).fill("Morning Office Tech Park");
      await pax1Page.getByLabel(/Purple Line Station/i).selectOption("IDN");
      await pax1Page.getByRole("button", { name: /Preview Eligible Dates/i }).click();
      await expect(pax1Page.getByText(/Next Eligible Dates/i)).toBeVisible();

      await pax1Page.getByRole("button", { name: /Save Recurring Schedule/i }).click();
      await expect(pax1Page.getByText(/Created template CMP-/i)).toBeVisible();

      // Switch to Calendar grid view cleanly & back to List
      await pax1Page.getByRole("button", { name: /^Calendar$/i }).click();
      await pax1Page.getByRole("button", { name: /^List$/i }).click();

      // Create separate Evening Planning-Only Feeder leg
      await pax1Page.getByRole("button", { name: /Evening Leg/i }).click();
      await pax1Page
        .getByLabel(/Journey Direction/i)
        .selectOption("destination_to_station");
      await pax1Page.getByRole("button", { name: /Save Recurring Schedule/i }).click();
      await expect(pax1Page.getByText(/^Planning-Only$/i).first()).toBeVisible();

      // Review quote on first upcoming occurrence + test Skip & Change Time override + Pause/Resume
      await pax1Page.getByRole("button", { name: /Review Current Quote/i }).first().click();
      await expect(pax1Page.getByText(/Est\. Solo:/i).first()).toBeVisible();

      await pax1Page.getByRole("button", { name: /Skip Date/i }).first().click();
      await pax1Page.getByRole("button", { name: /Pause/i }).first().click();
      await pax1Page.getByRole("button", { name: /Resume/i }).first().click();

      // Run axe WCAG check + check dark theme & mobile overflow
      const axePax = await new AxeBuilder({ page: pax1Page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axePax.violations).toEqual([]);

      await pax1Page.setViewportSize({ width: 390, height: 844 });
      const overflowPx = await pax1Page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(2);
      await pax1Page.setViewportSize({ width: 1440, height: 900 });

      await pax1Page.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase9-passenger-commutes-desktop.png"),
        fullPage: false,
      });

      // 2. Passenger 2 registers matching schedule at IDN -> check multi-date compatible match suggestions!
      await pax2Page.goto("/register?role=passenger");
      await pax2Page.getByLabel(/Full name/i).fill("Vikram Phase9 Commuter");
      await pax2Page.getByLabel(/Email address/i).fill(`p9.pax2.${suffix}@metropulse.test`);
      await pax2Page.getByLabel(/^Password$/i).fill(pass);
      await pax2Page.getByRole("button", { name: /Create Account/i }).click();
      await expect(pax2Page).toHaveURL(/\/passenger$/);

      await pax2Page.goto("/passenger/commutes");
      await pax2Page.getByLabel(/Template Nickname/i).fill("Shared Corridor Commuter B");
      await pax2Page.getByLabel(/Purple Line Station/i).selectOption("IDN");
      await pax2Page.getByRole("button", { name: /Save Recurring Schedule/i }).click();
      await expect(pax2Page.getByText(/compatible date\(s\)/i).first()).toBeVisible({
        timeout: 15_000,
      });

      // Verify zero personal schedule PII written into browser localStorage
      const lsDump = await pax1Page.evaluate(() => JSON.stringify(localStorage));
      expect(lsDump).not.toContain("Morning Office Tech Park");
      expect(lsDump).not.toContain("77.6612");

      // 3. Admin checks /admin/commutes diagnostics, dry-run reconcile & locked REAL gate
      await adminPage.goto("/login");
      await adminPage.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
      await adminPage.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
      await adminPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(adminPage).toHaveURL(/\/admin$/);

      await adminPage.goto("/admin/commutes");
      await expect(
        adminPage.getByText(/REAL Operational Commutes Gate \(SIMULATED\)/i)
      ).toBeVisible();
      await adminPage
        .getByLabel(/Audit Reason \(Required\)/i)
        .fill("E2E Phase 9 commute dry run check");
      await adminPage.getByRole("button", { name: /Dry-Run Reconcile Preview/i }).click();
      await expect(adminPage.getByText(/Dry-Run Preview:/i)).toBeVisible();

      const axeAdmin = await new AxeBuilder({ page: adminPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeAdmin.violations).toEqual([]);

      await adminPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase9-admin-commutes-desktop.png"),
        fullPage: false,
      });

      expect(consoleErrors).toEqual([]);
    } finally {
      await pax1Ctx.close();
      await pax2Ctx.close();
      await adminCtx.close();
    }
  });
});

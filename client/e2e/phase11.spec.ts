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

test.describe("MetroPulse Phase 11 Driver & Operator Analytics E2E", () => {
  test("Driver analytics empty/populated modes, Operator fleet k-anonymity & Admin data-quality/pilot-readiness/reconcile across responsive viewports with WCAG checks", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];

    const drvCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const opCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const drvPage = await drvCtx.newPage();
    const opPage = await opCtx.newPage();
    const adminPage = await adminCtx.newPage();

    for (const p of [drvPage, opPage, adminPage]) {
      p.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
    }

    try {
      // 1. Approved Driver logs in & inspects Analytics & Estimated Fare Activity across modes & 360/768/1440 widths
      await drvPage.goto("/login");
      await drvPage.getByLabel(/Email address/i).fill("e2e.driver.approved@metropulse.test");
      await drvPage.getByLabel(/^Password$/i).fill("E2eDriverPass#2026!");
      await drvPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(drvPage).toHaveURL(/\/driver$/);

      await drvPage.goto("/driver/earnings");
      await expect(
        drvPage.getByText(/Estimated fare activity \(Estimate-only/i)
      ).toBeVisible();
      await expect(
        drvPage.getByText(/Real Cash \/ Payout: Unavailable/i)
      ).toBeVisible();

      // Switch to REAL mode cleanly -> never leaks simulated totals
      await drvPage.getByLabel(/Analytics mode selector/i).selectOption("REAL");
      await expect(
        drvPage.getByText(/READ-ONLY REAL DATA VIEW/i)
      ).toBeVisible();
      await drvPage.getByLabel(/Analytics mode selector/i).selectOption("SIMULATED");

      // Accessibility + Responsive 360px / 768px / 1440px checks
      const axeDrv = await new AxeBuilder({ page: drvPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeDrv.violations).toEqual([]);

      for (const vp of [
        { width: 360, height: 800 },
        { width: 768, height: 1024 },
        { width: 1440, height: 900 },
      ]) {
        await drvPage.setViewportSize(vp);
        const overflow = await drvPage.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(2);
      }

      await drvPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase11-driver-analytics-desktop.png"),
        fullPage: false,
      });

      // 2. Approved Operator verifies Fleet Analytics isolation & privacy notice
      await opPage.goto("/login");
      await opPage.getByLabel(/Email address/i).fill("e2e.operator.approved@metropulse.test");
      await opPage.getByLabel(/^Password$/i).fill("E2eOperatorPass#2026!");
      await opPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(opPage).toHaveURL(/\/operator$/);

      await opPage.goto("/operator/analytics");
      await expect(
        opPage.getByText(/Operator Fleet & Corridor Analytics/i)
      ).toBeVisible();
      await expect(
        opPage.getByText(/Organization Isolation & K-Anonymity Privacy Notice/i)
      ).toBeVisible();

      const axeOp = await new AxeBuilder({ page: opPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeOp.violations).toEqual([]);

      await opPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase11-operator-analytics-desktop.png"),
        fullPage: false,
      });

      // 3. Admin verifies Corridor Analytics, Pilot Readiness checklist & Dry-Run / Execute Reconciliation
      await adminPage.goto("/login");
      await adminPage.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
      await adminPage.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
      await adminPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(adminPage).toHaveURL(/\/admin$/);

      await adminPage.goto("/admin/analytics");
      await expect(
        adminPage.getByText(/Real Operational Release Gate: FAIL-CLOSED LOCKED/i)
      ).toBeVisible();
      await expect(
        adminPage.getByText(/Pilot Readiness Evidence-Gap Checklist/i)
      ).toBeVisible();

      await adminPage.getByRole("button", { name: /Dry-Run Preview/i }).click();
      await expect(adminPage.getByText(/Dry-Run Preview: scanned/i)).toBeVisible();

      await adminPage.getByRole("button", { name: /Execute Rollup Reconcile/i }).click();
      await expect(
        adminPage.getByText(/Reconciliation Executed: scanned/i)
      ).toBeVisible();

      // Switch Admin view to REAL -> Forecast Error explicitly shows Unavailable
      await adminPage.getByLabel(/Admin analytics mode/i).selectOption("REAL");
      await expect(
        adminPage.getByText(/Forecast Error \(unavailable\)/i)
      ).toBeVisible();

      const axeAdmin = await new AxeBuilder({ page: adminPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeAdmin.violations).toEqual([]);

      await adminPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase11-admin-analytics-desktop.png"),
        fullPage: false,
      });

      // Verify no analytics financial/org payloads stored in browser localStorage
      const lsData = await drvPage.evaluate(() => JSON.stringify(localStorage));
      expect(lsData).not.toContain("completedRideEstimatedFareTotalPaise");
      expect(lsData).not.toContain("E2eDriverPass");

      expect(consoleErrors).toEqual([]);
    } finally {
      await drvCtx.close();
      await opCtx.close();
      await adminCtx.close();
    }
  });
});

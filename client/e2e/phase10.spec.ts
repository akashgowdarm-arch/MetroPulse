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

test.describe("MetroPulse Phase 10 Disruption-Aware Mobility E2E", () => {
  test("Admin triggers SIMULATED disruption & tests locked REAL gate, Passenger views unknown vs SIMULATED corridor status & review-only alternatives with WCAG & mobile checks", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];

    const paxCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const paxPage = await paxCtx.newPage();
    const adminPage = await adminCtx.newPage();

    for (const p of [paxPage, adminPage]) {
      p.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
    }

    try {
      const suffix = Date.now();
      const pass = "Phase10E2ePass#2026!";

      // 1. Admin logs in, inspects locked REAL gate, triggers WHTM simulated disruption + manual reviewed advisory
      await adminPage.goto("/login");
      await adminPage.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
      await adminPage.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
      await adminPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(adminPage).toHaveURL(/\/admin$/);

      await adminPage.goto("/admin/disruptions");
      await expect(
        adminPage.getByText(/Real Operational Disruption Gate: FAIL-CLOSED LOCKED/i)
      ).toBeVisible();

      // Test Real Gate Lock button (expects 409 error notice rendered honestly)
      await adminPage
        .getByRole("button", { name: /Test Real Gate Lock/i })
        .click();
      await expect(adminPage.getByText(/Governance Guard Rejected Action/i)).toBeVisible();

      // Trigger deterministic SIMULATED WHTM terminal closure + reconcile
      await adminPage
        .getByRole("button", { name: /Simulate WHTM Terminal Closed/i })
        .click();
      await expect(
        adminPage.getByText(/Triggered 1 simulated disruption scenario/i)
      ).toBeVisible();

      await adminPage
        .getByRole("button", { name: /Run Bounded Reconcile/i })
        .click();
      await expect(adminPage.getByText(/Reconciled cleanly/i)).toBeVisible();

      const axeAdmin = await new AxeBuilder({ page: adminPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeAdmin.violations).toEqual([]);

      await adminPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase10-admin-disruptions-desktop.png"),
        fullPage: false,
      });

      // 2. Passenger registers, views Stations page with honest Real UNKNOWN feed + SIMULATED WHTM closure, computes review-only alternatives & confirms review choice
      await paxPage.goto("/register?role=passenger");
      await paxPage.getByLabel(/Full name/i).fill("Meera Phase10 Commuter");
      await paxPage.getByLabel(/Email address/i).fill(`p10.pax.${suffix}@metropulse.test`);
      await paxPage.getByLabel(/^Password$/i).fill(pass);
      await paxPage.getByRole("button", { name: /Create Account/i }).click();
      await expect(paxPage).toHaveURL(/\/passenger$/);

      await paxPage.goto("/passenger/stations");
      await expect(
        paxPage.getByText(/Real BMRCL Alert Status: UNKNOWN/i)
      ).toBeVisible();
      await expect(
        paxPage.getByText(/Active SIMULATED Corridor Disruption/i)
      ).toBeVisible();

      // Select Whitefield (Kadugodi) (WHTM) from station list and request review-only alternatives
      await paxPage.getByRole("button", { name: /Whitefield \(Kadugodi\)/i }).click();
      await paxPage
        .getByRole("button", { name: /Find SIMULATED Alternatives near WHTM/i })
        .click();
      await expect(
        paxPage.getByText(/Review-Only Alternatives/i)
      ).toBeVisible({ timeout: 15_000 });

      await paxPage.getByRole("button", { name: /Select for Review/i }).first().click();
      await expect(
        paxPage.getByText(/Alternative Reviewed \(No Booking Confirmed\)/i)
      ).toBeVisible();

      // Accessibility & mobile layout check (390px)
      const axePax = await new AxeBuilder({ page: paxPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axePax.violations).toEqual([]);

      await paxPage.setViewportSize({ width: 390, height: 844 });
      const overflowPx = await paxPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(2);
      await paxPage.setViewportSize({ width: 1440, height: 900 });

      await paxPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase10-passenger-disruption-alternatives-desktop.png"),
        fullPage: false,
      });

      // 3. Admin resolves the simulated disruption cleanly so subsequent specs inspect clean state
      await adminPage.getByRole("button", { name: /^Refresh$/i }).click();
      await adminPage.getByRole("button", { name: /Mark Resolved/i }).first().click();
      await expect(adminPage.getByText(/Disruption lifecycle transitioned safely/i)).toBeVisible();

      const unexpectedErrors = consoleErrors.filter(
        (msg) => !msg.includes("status of 409 (Conflict)")
      );
      expect(unexpectedErrors).toEqual([]);
    } finally {
      await paxCtx.close();
      await adminCtx.close();
    }
  });
});

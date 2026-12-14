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

test.describe("MetroPulse Phase 8 Real-Time Ride Coordination E2E", () => {
  test("Individual simulated ride end-to-end across concurrent driver, passenger & admin browser contexts", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];

    const driverCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const paxCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const driverPage = await driverCtx.newPage();
    const paxPage = await paxCtx.newPage();
    const adminPage = await adminCtx.newPage();

    for (const p of [driverPage, paxPage, adminPage]) {
      p.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
    }

    try {
      const suffix = Date.now();
      const paxEmail = `p8.indiv.${suffix}@metropulse.test`;
      const pass = "Phase8E2ePass#2026!";

      // 1. Approved driver logs in & stays online with consented location at IDN
      await driverPage.goto("/login");
      await driverPage.getByLabel(/Email address/i).fill("e2e.driver.approved@metropulse.test");
      await driverPage.getByLabel(/^Password$/i).fill("E2eDriverPass#2026!");
      await driverPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(driverPage).toHaveURL(/\/driver$/);

      await driverPage.goto("/driver/positioning");
      await expect(driverPage.getByText(/Eligible for Positioning/i)).toBeVisible();
      const consentBox = driverPage.getByLabel(/Explicit Location Opt-In/i);
      if (!(await consentBox.isChecked())) {
        await consentBox.check();
      }
      await driverPage
        .getByRole("button", { name: /Go Available|Update Online Seats/i })
        .click();
      await expect(driverPage.getByText(/Status: available/i)).toBeVisible();

      await driverPage.getByLabel(/Low-Data Manual Station Fallback/i).selectOption("IDN");
      await driverPage.getByRole("button", { name: /Set Station Location/i }).click();
      await expect(driverPage.getByText(/Fresh location via/i)).toBeVisible();

      // 2. Passenger registers, creates individual request draft & confirms dispatch
      await paxPage.goto("/register?role=passenger");
      await paxPage.getByLabel(/Full name/i).fill("Meera Phase8 Commuter");
      await paxPage.getByLabel(/Email address/i).fill(paxEmail);
      await paxPage.getByLabel(/^Password$/i).fill(pass);
      await paxPage.getByRole("button", { name: /Create Account/i }).click();
      await expect(paxPage).toHaveURL(/\/passenger$/);

      await paxPage.goto("/passenger/rides");
      await paxPage.getByRole("tab", { name: /Individual Ride \(Phase 8\)/i }).click();
      await expect(
        paxPage.getByText(/Request Individual Simulated Last-Mile Ride/i)
      ).toBeVisible();
      await paxPage.getByRole("button", { name: /Review Simulated Solo Estimate/i }).click();

      await expect(
        paxPage.getByText(/Phase 8 Simulated Ride Requests, Boarding Verification/i)
      ).toBeVisible();
      await paxPage.getByRole("button", { name: /Confirm Simulated Dispatch/i }).click();
      await expect(paxPage.getByText(/offer_pending/i)).toBeVisible();

      // 3. Driver receives live offer via socket/query -> accepts -> sends private chat & marks arrived
      await expect(driverPage.getByText(/Pending Targeted Ride Offers/i)).toBeVisible({
        timeout: 15_000,
      });
      await driverPage.getByRole("button", { name: /Accept Offer/i }).first().click();
      await expect(driverPage.getByText(/Active: assigned/i)).toBeVisible();

      await driverPage
        .getByLabel(/Driver message to selected passenger party/i)
        .fill("Arriving at Indiranagar Bay A cleanly.");
      await driverPage.getByRole("button", { name: /^Send$/i }).click();
      await expect(
        driverPage.getByText(/Arriving at Indiranagar Bay A cleanly\./i)
      ).toBeVisible();

      await driverPage.getByRole("button", { name: /Mark Arrived/i }).click();
      await expect(driverPage.getByText(/Active: driver_arrived/i)).toBeVisible();

      const axeDriver = await new AxeBuilder({ page: driverPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeDriver.violations).toEqual([]);
      await driverPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase8-driver-ride-desktop.png"),
        fullPage: false,
      });

      // 4. Passenger receives notification, inspects chat, generates private boarding code, checks 390px mobile
      await expect(
        paxPage.getByText(/Arriving at Indiranagar Bay A cleanly\./i)
      ).toBeVisible({ timeout: 15_000 });
      await paxPage.getByRole("button", { name: /Generate Pickup Code/i }).click();
      const codeBanner = paxPage.locator("p.tracking-widest").first();
      await expect(codeBanner).toBeVisible();
      const pickupCode = (await codeBanner.innerText()).trim();
      expect(pickupCode).toMatch(/^\d{6}$/);

      await paxPage.setViewportSize({ width: 390, height: 844 });
      const paxOverflow = await paxPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(paxOverflow).toBe(false);
      await paxPage.setViewportSize({ width: 1440, height: 900 });

      await paxPage.goto("/passenger/notifications");
      await expect(paxPage.getByText(/Driver Arrived/i).first()).toBeVisible();

      // 5. Driver verifies boarding code -> Start Trip -> Drop Off -> Complete Ride & goes offline cleanly
      await driverPage.getByPlaceholder(/6-digit code/i).fill(pickupCode);
      await driverPage.getByRole("button", { name: /Verify & Board/i }).click();
      await expect(driverPage.getByText(/Active: boarding/i)).toBeVisible();

      await driverPage.getByRole("button", { name: /Start Trip/i }).click();
      await expect(driverPage.getByText(/Active: in_progress/i)).toBeVisible();

      await driverPage.getByRole("button", { name: /Drop Off Stop #1/i }).click();
      await driverPage.getByRole("button", { name: /Complete Ride/i }).click();
      await expect(
        driverPage.getByText(/No pending ride offers or active assigned ride/i)
      ).toBeVisible();

      const goOff = driverPage.getByRole("button", { name: /^Go Offline$/i });
      if (await goOff.isVisible().catch(() => false)) {
        await goOff.click();
      }

      // 6. Admin Ride Ops Governance (/admin/rides)
      await adminPage.goto("/login");
      await adminPage.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
      await adminPage.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
      await adminPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(adminPage).toHaveURL(/\/admin$/);

      await adminPage.goto("/admin/rides");
      await expect(
        adminPage.getByText(/REAL Ride Dispatch LOCKED \(Fail-Closed\)/i)
      ).toBeVisible();
      await adminPage
        .getByRole("button", { name: /Reconcile Stale Offers & Requests/i })
        .click();
      await expect(adminPage.getByText(/Reconciled cleanly:/i)).toBeVisible();
      await expect(adminPage.getByText(/RIDE-SIM-/i).first()).toBeVisible();

      const axeAdmin = await new AxeBuilder({ page: adminPage })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(axeAdmin.violations).toEqual([]);
      await adminPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "phase8-admin-rides-desktop.png"),
        fullPage: false,
      });

      expect(consoleErrors).toEqual([]);
    } finally {
      await driverCtx.close();
      await paxCtx.close();
      await adminCtx.close();
    }
  });

  test("Two separately authenticated passengers convert a mutually accepted pooling proposal into a pooled Phase 8 dispatch without peer data leakage", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const driverCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const paxACtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const paxBCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const driverPage = await driverCtx.newPage();
    const paxAPage = await paxACtx.newPage();
    const paxBPage = await paxBCtx.newPage();

    try {
      const suffix = Date.now();
      const paxAEmail = `p8.poolA.${suffix}@metropulse.test`;
      const paxBEmail = `p8.poolB.${suffix}@metropulse.test`;
      const pass = "Phase8PoolPass#2026!";

      // Approved driver online at KRAM (Krishnarajapura)
      await driverPage.goto("/login");
      await driverPage.getByLabel(/Email address/i).fill("e2e.driver.approved@metropulse.test");
      await driverPage.getByLabel(/^Password$/i).fill("E2eDriverPass#2026!");
      await driverPage.getByRole("button", { name: /Sign In/i }).click();
      await expect(driverPage).toHaveURL(/\/driver$/);

      await driverPage.goto("/driver/positioning");
      const consentBox = driverPage.getByLabel(/Explicit Location Opt-In/i);
      if (!(await consentBox.isChecked())) await consentBox.check();
      await driverPage
        .getByRole("button", { name: /Go Available|Update Online Seats/i })
        .click();
      await expect(driverPage.getByText(/Status: available/i)).toBeVisible();
      await driverPage.getByLabel(/Low-Data Manual Station Fallback/i).selectOption("KRAM");
      await driverPage.getByRole("button", { name: /Set Station Location/i }).click();
      await expect(driverPage.getByText(/Fresh location via/i)).toBeVisible();

      // Passenger A creates pooling intent at KRAM
      await paxAPage.goto("/register?role=passenger");
      await paxAPage.getByLabel(/Full name/i).fill("Pooled Rider A");
      await paxAPage.getByLabel(/Email address/i).fill(paxAEmail);
      await paxAPage.getByLabel(/^Password$/i).fill(pass);
      await paxAPage.getByRole("button", { name: /Create Account/i }).click();
      await expect(paxAPage).toHaveURL(/\/passenger$/);
      await paxAPage.goto("/passenger/rides");
      await paxAPage.getByLabel(/Pickup Metro Station/i).selectOption("KRAM");
      await expect(paxAPage.getByLabel(/Pickup Zone/i)).toContainText("KRAM");
      await paxAPage.getByRole("button", { name: /Create Planning Intent/i }).click();
      await expect(
        paxAPage.getByText(/My Pooling Plans & Solo Comparisons \(1\)/i)
      ).toBeVisible();

      // Passenger B creates compatible intent at KRAM -> matches & accepts Phase 7 proposal
      await paxBPage.goto("/register?role=passenger");
      await paxBPage.getByLabel(/Full name/i).fill("Pooled Rider B");
      await paxBPage.getByLabel(/Email address/i).fill(paxBEmail);
      await paxBPage.getByLabel(/^Password$/i).fill(pass);
      await paxBPage.getByRole("button", { name: /Create Account/i }).click();
      await expect(paxBPage).toHaveURL(/\/passenger$/);
      await paxBPage.goto("/passenger/rides");
      await paxBPage.getByLabel(/Pickup Metro Station/i).selectOption("KRAM");
      await expect(paxBPage.getByLabel(/Pickup Zone/i)).toContainText("KRAM");
      await paxBPage
        .getByLabel(/Destination Cluster \/ Landmark/i)
        .selectOption("hoodi_industrial");
      await paxBPage.getByRole("button", { name: /Create Planning Intent/i }).click();
      await paxBPage.getByRole("button", { name: /Find Shared Match/i }).click();
      await paxBPage.getByRole("button", { name: /Accept Shared Plan/i }).click();
      await expect(paxBPage.getByText(/Consent 1\/2 accepted/i)).toBeVisible();

      // Passenger A refreshes -> sees shared proposal -> accepts -> Convert to Dispatch Handoff
      await paxAPage.getByRole("button", { name: /Refresh Plans/i }).click();
      await paxAPage.getByRole("button", { name: /Accept Shared Plan/i }).click();
      await expect(
        paxAPage.getByRole("button", { name: /Convert to Dispatch Handoff/i })
      ).toBeVisible();
      await paxAPage.getByRole("button", { name: /Convert to Dispatch Handoff/i }).click();
      await expect(paxAPage.getByText(/awaiting_dispatch_consent/i)).toBeVisible();
      await expect(paxAPage.getByText(/Consented 1\/2/i)).toBeVisible();

      // Passenger B confirms dispatch consent -> transitions cleanly to offer_pending & Driver accepts pooled ride
      await paxBPage.getByRole("tab", { name: /Active Ride & Chat \(Phase 8\)/i }).click();
      await paxBPage.getByRole("button", { name: /Confirm Simulated Dispatch/i }).click();
      await expect(paxBPage.getByText(/offer_pending/i)).toBeVisible();
      await expect(driverPage.getByText(/Pending Targeted Ride Offers/i)).toBeVisible({
        timeout: 15_000,
      });
      await driverPage.getByRole("button", { name: /Accept Offer/i }).first().click();
      await expect(driverPage.getByText(/Active: assigned/i)).toBeVisible();
      await driverPage.getByRole("button", { name: /Mark Arrived/i }).click();
      await expect(driverPage.getByText(/Active: driver_arrived/i)).toBeVisible();

      // Verify private 1-on-1 chat isolation & per-party boarding codes
      await paxAPage.getByRole("button", { name: /Sync Latest Snapshot/i }).click();
      await paxAPage.getByLabel(/Private ride chat message/i).fill("Secret Rider A Note Only");
      await paxAPage.getByRole("button", { name: /^Send$/i }).click();
      await expect(paxAPage.getByText(/Secret Rider A Note Only/i)).toBeVisible();

      await paxBPage.getByRole("button", { name: /Sync Latest Snapshot/i }).click();
      await expect(paxBPage.getByText(/Active: driver_arrived|Status: driver_arrived/i)).toBeVisible();
      await expect(paxBPage.getByText(/Secret Rider A Note Only/i)).toHaveCount(0);

      await paxAPage.getByRole("button", { name: /Generate Pickup Code/i }).click();
      const codeA = (await paxAPage.locator("p.tracking-widest").first().innerText()).trim();
      await paxBPage.getByRole("button", { name: /Generate Pickup Code/i }).click();
      const codeB = (await paxBPage.locator("p.tracking-widest").first().innerText()).trim();
      expect(codeA).toMatch(/^\d{6}$/);
      expect(codeB).toMatch(/^\d{6}$/);

      // Driver boards both parties matching by destination cluster label (order-independent)
      const cardA = driverPage
        .locator("div.rounded-lg.border")
        .filter({ hasText: /ITPL Main Road/i })
        .first();
      await cardA.getByPlaceholder(/6-digit code/i).fill(codeA);
      await cardA.getByRole("button", { name: /Verify & Board/i }).click();
      await expect(driverPage.getByText(/Active: boarding/i)).toBeVisible();

      const cardB = driverPage
        .locator("div.rounded-lg.border")
        .filter({ hasText: /Hoodi Circle/i })
        .first();
      await cardB.getByPlaceholder(/6-digit code/i).fill(codeB);
      await cardB.getByRole("button", { name: /Verify & Board/i }).click();

      await driverPage.getByRole("button", { name: /Start Trip/i }).click();
      await expect(driverPage.getByText(/Active: in_progress/i)).toBeVisible();

      // Drop off ordered stops -> Complete pooled ride
      await driverPage.getByRole("button", { name: /Drop Off Stop #1/i }).click();
      await driverPage.getByRole("button", { name: /Drop Off Stop #2/i }).click();
      await driverPage.getByRole("button", { name: /Complete Ride/i }).click();
      await expect(
        driverPage.getByText(/No pending ride offers or active assigned ride/i)
      ).toBeVisible();

      const goOff = driverPage.getByRole("button", { name: /^Go Offline$/i });
      if (await goOff.isVisible().catch(() => false)) {
        await goOff.click();
      }
    } finally {
      await driverCtx.close();
      await paxACtx.close();
      await paxBCtx.close();
    }
  });
});

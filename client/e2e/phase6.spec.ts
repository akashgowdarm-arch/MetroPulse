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

test.describe("MetroPulse Phase 6 Intelligent Driver Positioning E2E", () => {
  test("Pending driver gate, approved driver availability/consent/manual fallback/accept/arrival lifecycle, passenger privacy, operator overview, and admin governance", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const suffix = Date.now();
    const pendingDriverEmail = `p6.pending.${suffix}@metropulse.test`;
    const pass = "Phase6E2ePass#2026!";

    // 1. Register pending driver -> must be blocked from going online
    await page.goto("/register?role=driver");
    await page.getByLabel(/Full name/i).fill("Pending P6 Driver");
    await page.getByLabel(/Email address/i).fill(pendingDriverEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/driver$/);

    await page.goto("/driver/positioning");
    await expect(
      page.getByText(/Verification Required Before Going Online/i)
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Go Available/i })
    ).toBeDisabled();
    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 2. Approved driver E2E positioning lifecycle
    await page.getByLabel(/Email address/i).fill("e2e.driver.approved@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eDriverPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/driver(\/positioning)?$/);

    await page.goto("/driver/positioning");
    await expect(page.getByText(/Eligible for Positioning/i)).toBeVisible();

    // Ensure clean starting state: if already online/committed from prior run, go offline first
    const goOfflineBtn = page.getByRole("button", { name: /^Go Offline$/i });
    if (await goOfflineBtn.isVisible().catch(() => false)) {
      await goOfflineBtn.click();
      await expect(page.getByText(/Status: offline/i)).toBeVisible();
    }

    // Grant opt-in location consent + go available
    const consentCheckbox = page.getByLabel(/Explicit Location Opt-In/i);
    if (!(await consentCheckbox.isChecked())) {
      await consentCheckbox.check();
    }

    const goAvailableBtn = page.getByRole("button", {
      name: /Go Available|Update Online Seats/i,
    });
    await goAvailableBtn.click();
    await expect(page.getByText(/Status: available/i)).toBeVisible();

    // Set manual station fallback at IDN (safe against geolocation permission denial)
    await page.getByLabel(/Low-Data Manual Station Fallback/i).selectOption("IDN");
    await page.getByRole("button", { name: /Set Station Location/i }).click();
    await expect(page.getByText(/Fresh location via/i)).toBeVisible();

    // Request recommendations
    const recBtn = page.getByRole("button", { name: /Get Recommendations/i });
    if (await recBtn.isEnabled()) {
      await recBtn.click();
      await expect(page.getByText(/Wait-Time Calibration Notice:/i)).toBeVisible();
    }

    // If a zone recommendation is offered (not locked in cooldown), accept and report arrival
    const acceptBtn = page.getByRole("button", { name: /Accept Zone/i }).first();
    if (await acceptBtn.isVisible().catch(() => false)) {
      await acceptBtn.click();
      await expect(
        page.getByText(/Active Repositioning Commitment/i)
      ).toBeVisible();
      await page.getByRole("button", { name: /Report Arrival/i }).click();
      await expect(page.getByText(/Status: available/i)).toBeVisible();
    }

    // Switch to Map & Supply tab briefly & scan accessibility
    await page.getByRole("button", { name: /Map & Supply/i }).click();
    await expect(
      page.getByText(/Corridor Station Supply vs Comparable Demand/i)
    ).toBeVisible();

    const axeDriver = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeDriver.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase6-driver-positioning-desktop.png"),
      fullPage: false,
    });

    // Mobile 390px overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(mobileOverflow).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Clean up location & go offline before sign-out
    await page.getByRole("button", { name: /List Mode/i }).click();
    const deleteLocBtn = page.getByRole("button", {
      name: /Delete Location & Consent/i,
    });
    if (await deleteLocBtn.isVisible().catch(() => false)) {
      await deleteLocBtn.click();
    }
    const offBtn2 = page.getByRole("button", { name: /^Go Offline$/i });
    if (await offBtn2.isVisible().catch(() => false)) {
      await offBtn2.click();
    }
    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 3. Approved operator fleet & supply view
    await page.getByLabel(/Email address/i).fill("e2e.operator.approved@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eOperatorPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/operator$/);

    await page.goto("/operator/fleet");
    await expect(
      page.getByText(/Fleet Readiness & Supply Overview/i)
    ).toBeVisible();
    await expect(
      page.getByText(/exact individual driver GPS coordinates are omitted/i)
    ).toBeVisible();
    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 4. Admin positioning governance (/admin/positioning)
    await page.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto("/admin/positioning");
    await expect(
      page.getByText(/Real Operational Positioning LOCKED/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Pickup Zone Eligibility Breakdown/i)
    ).toBeVisible();

    await page.getByLabel(/Audit Reason/i).fill("E2E Phase 6 policy verification");
    await page.getByRole("button", { name: /Save Policy Version/i }).click();
    await page.getByRole("button", { name: /Publish Policy/i }).click();
    await expect(
      page.getByText(/Updated positioning policy version:/i)
    ).toBeVisible();

    const axeAdmin = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeAdmin.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase6-admin-positioning-desktop.png"),
      fullPage: false,
    });

    // 5. Passenger station discovery privacy boundary check
    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/register?role=passenger");
    await page.getByLabel(/Full name/i).fill("Passenger P6 Privacy");
    await page.getByLabel(/Email address/i).fill(`p6.pax.${suffix}@metropulse.test`);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/passenger$/);

    await page.goto("/passenger/stations");
    await expect(
      page.getByText(/Individual driver locations and positioning moves are strictly private/i)
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});

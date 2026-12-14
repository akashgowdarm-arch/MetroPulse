import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const SCREENSHOT_DIR = path.resolve(
  "test-results/screenshots"
);

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

async function assertNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  expect(hasOverflow).toBe(false);
}

test.describe("MetroPulse Phase 3 E2E, Accessibility, Responsive & Role Journeys", () => {
  test("Public landing page: responsive desktop/mobile, dark/light themes, keyboard nav, zero console errors & axe WCAG AA scan", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(
      page.getByText(/AI-Powered Mobility Intelligence & Last-Mile Connectivity/i)
    ).toBeVisible();
    await expect(page.getByText(/API Status: Connected/i)).toBeVisible({
      timeout: 10000,
    });
    await assertNoHorizontalOverflow(page);

    // WCAG 2.2 AA scan in dark mode
    const axeDark = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(axeDark.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "landing-desktop-dark.png"),
      fullPage: false,
    });

    // Switch to light mode & scan
    await page.getByRole("button", { name: /Switch to light mode/i }).click();
    const axeLight = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeLight.violations).toEqual([]);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "landing-desktop-light.png"),
      fullPage: false,
    });
    await page.getByRole("button", { name: /Switch to dark mode/i }).click();

    // Mobile viewports (390px and 360px)
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "landing-mobile-390-dark.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 360, height: 800 });
    await assertNoHorizontalOverflow(page);

    // Keyboard navigation sanity check
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Tab");
    const activeTag = await page.evaluate(() => document.activeElement?.tagName);
    expect(activeTag).toBeTruthy();

    // Verify no secrets leaked in localStorage
    const localStorageKeys = await page.evaluate(() =>
      Object.keys(window.localStorage)
    );
    expect(localStorageKeys.join(",")).not.toMatch(/token|secret|password/i);
    expect(consoleErrors).toEqual([]);
  });

  test("End-to-end journeys: Passenger, Driver, Operator, and Administrator", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const suffix = Date.now();
    const passengerEmail = `e2e.passenger.${suffix}@metropulse.test`;
    const driverEmail = `e2e.driver.${suffix}@metropulse.test`;
    const operatorEmail = `e2e.operator.${suffix}@metropulse.test`;
    const strongPass = "E2eMetroPulse#2026!";

    // 1. PASSENGER JOURNEY
    await page.goto("/register?role=passenger");
    await page.getByLabel(/Full name/i).fill("Aarav E2E Passenger");
    await page.getByLabel(/Email address/i).fill(passengerEmail);
    await page.getByLabel(/^Password$/i).fill(strongPass);
    await page.getByRole("button", { name: /Create Account/i }).click();

    await expect(page).toHaveURL(/\/passenger$/);
    await expect(page.getByText(/Welcome, Aarav E2E Passenger/i)).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "passenger-home-desktop.png"),
    });

    // Passenger blocked from /admin
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/forbidden/);

    // Passenger station discovery + profile update
    await page.goto("/passenger/stations");
    await expect(page.getByText(/Metro Data Mode:/i)).toBeVisible();
    await page.goto("/passenger/profile");
    await page.getByLabel(/Preferred Language/i).selectOption("kn");
    await page.getByRole("button", { name: /Save Changes/i }).click();
    await expect(page.getByText(/Profile preferences saved/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /ಸೈನ್ ಔಟ್/i })).toBeVisible();

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 2. DRIVER JOURNEY (register, profile, vehicle, private upload, verification submit)
    await page.goto("/register?role=driver");
    await page.getByLabel(/Full name/i).fill("Kiran E2E Driver");
    await page.getByLabel(/Email address/i).fill(driverEmail);
    await page.getByLabel(/^Password$/i).fill(strongPass);
    await page.getByRole("button", { name: /Create Account/i }).click();

    await expect(page).toHaveURL(/\/driver$/);
    await expect(
      page.getByText(/Operational Capabilities Locked Until Verification Approval/i)
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "driver-home-desktop.png"),
    });

    // Driver register vehicle
    await page.goto("/driver/vehicles");
    const regNo = `KA03E2E${String(suffix).slice(-4)}`;
    await page.getByLabel(/Registration number/i).fill(regNo);
    await page.getByRole("button", { name: /Register Vehicle/i }).click();
    await expect(page.getByText(regNo)).toBeVisible();

    // Driver upload valid PNG & submit verification
    await page.goto("/driver/verification");
    await page.getByLabel(/File \(JPEG, PNG, PDF\)/i).setInputFiles({
      name: "dl.png",
      mimeType: "image/png",
      buffer: VALID_PNG_BYTES,
    });
    await page.getByRole("button", { name: /Upload Document/i }).click();
    await expect(page.getByText(/Document uploaded privately/i)).toBeVisible();

    await page.getByRole("button", { name: /Submit for Review/i }).click();
    await expect(page.getByText(/under_review/i).first()).toBeVisible();

    await page.getByTestId("sign-out-button").click();

    // 3. OPERATOR JOURNEY (register, verify gated invite, submit verification)
    await page.goto("/register?role=operator");
    await page.getByLabel(/Full name/i).fill("Whitefield Op E2E");
    await page.getByLabel(/Email address/i).fill(operatorEmail);
    await page.getByLabel(/Organization name/i).fill(`WF Collective ${suffix}`);
    await page.getByLabel(/^Password$/i).fill(strongPass);
    await page.getByRole("button", { name: /Create Account/i }).click();

    await expect(page).toHaveURL(/\/operator$/);
    await page.goto("/operator/members");
    await expect(page.getByText(/Invitations Restricted/i)).toBeVisible();
    await page.goto("/operator/verification");
    await page.getByRole("button", { name: /Submit Verification/i }).click();
    await expect(page.getByText(/under_review/i).first()).toBeVisible();

    await page.getByTestId("sign-out-button").click();

    // 4. ADMINISTRATOR JOURNEY (login seeded controlled admin, review driver, check audit logs)
    await page.goto("/login");
    await page.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText(/Platform Administration Console/i)).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "admin-overview-desktop.png"),
    });

    await page.goto("/admin/drivers");
    await expect(page.getByText(/Kiran E2E Driver/i).first()).toBeVisible();
    await page.getByRole("button", { name: /^Review$/i }).first().click();
    await page.getByRole("button", { name: /Confirm Decision/i }).click();
    await expect(
      page.locator("span", { hasText: /^approved$/i }).first()
    ).toBeVisible();

    await page.goto("/admin/audit-logs");
    await expect(page.getByText(/ADMIN_DRIVER_APPROVED/i).first()).toBeVisible();

    // Mobile check on authenticated dashboard
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "admin-mobile-390.png"),
    });
  });
});

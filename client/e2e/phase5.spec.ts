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

test.describe("MetroPulse Phase 5 ML Demand Forecasting E2E (Live FastAPI + Express + MongoDB)", () => {
  test("Driver demand intelligence (list + map + simulated warnings), Operator corridor overview & Admin ML governance", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const suffix = Date.now();
    const driverEmail = `p5.driver.${suffix}@metropulse.test`;
    const operatorEmail = `p5.operator.${suffix}@metropulse.test`;
    const pass = "Phase5E2ePass#2026!";

    // 1. Register driver & visit Demand Intelligence
    await page.goto("/register?role=driver");
    await page.getByLabel(/Full name/i).fill("Vikram Phase5 Driver");
    await page.getByLabel(/Email address/i).fill(driverEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/driver$/);

    await page.goto("/driver/demand");
    await expect(
      page.getByText(/SIMULATED FORECAST DATA — NOT REAL BENGALURU DEMAND/i)
    ).toBeVisible();
    await expect(page.getByText(/#1 Indiranagar \(IDN\)/i)).toBeVisible();
    await expect(page.getByText(/Cumulative Next 15m/i)).toBeVisible();

    // Horizon toggle 30m -> updates cards cleanly
    await page.getByRole("button", { name: /Next 30 min/i }).click();
    await expect(page.getByText(/Cumulative 30m/i).first()).toBeVisible();

    // Map Overlay toggle -> Leaflet map + legend + OSM attribution + WCAG AA scan
    await page.getByRole("button", { name: /Map Overlay/i }).click();
    await expect(
      page.getByText(/Station-based markers \(not street-level surface\)/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Tiles © OpenStreetMap contributors/i)
    ).toBeVisible();

    const axeDriver = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeDriver.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase5-driver-demand-desktop.png"),
      fullPage: false,
    });

    // Responsive 390px check
    await page.setViewportSize({ width: 390, height: 844 });
    const drvOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(drvOverflow).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 2. Register operator & inspect Fleet corridor demand overview
    await page.goto("/register?role=operator");
    await page.getByLabel(/Full name/i).fill("Anitha Phase5 Op");
    await page.getByLabel(/Email address/i).fill(operatorEmail);
    await page.getByLabel(/Organization name/i).fill(`ITPL Feeder ${suffix}`);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/operator$/);

    await page.goto("/operator/fleet");
    await expect(
      page.getByText(/Corridor Station Demand Overview \(Phase 5\)/i)
    ).toBeVisible();
    await expect(page.getByText(/Mode: SIMULATED/i)).toBeVisible();

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 3. Admin Forecast & ML Governance (/admin/forecast)
    await page.goto("/login");
    await page.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto("/admin/forecast");
    await expect(
      page.getByText(/Real Operational Forecasting: BLOCKED \/ INACTIVE/i)
    ).toBeVisible();
    await expect(
      page.getByText(/mp-simulated-hist_gbdt-/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Blocked from REAL operational promotion/i).first()
    ).toBeVisible();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase5-admin-forecast.png"),
      fullPage: false,
    });

    const axeAdmin = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeAdmin.violations).toEqual([]);

    expect(consoleErrors).toEqual([]);
  });
});

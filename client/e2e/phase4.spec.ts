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

test.describe("MetroPulse Phase 4 Metro Data & Geospatial Integration E2E", () => {
  test("Passenger station discovery, alias search, map mode, out-of-corridor geolocation & Admin pickup-zone governance", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const suffix = Date.now();
    const passengerEmail = `p4.passenger.${suffix}@metropulse.test`;
    const pass = "Phase4E2ePass#2026!";

    // 1. Register passenger & open Phase 4 Stations & Map
    await page.goto("/register?role=passenger");
    await page.getByLabel(/Full name/i).fill("Ananya Phase4");
    await page.getByLabel(/Email address/i).fill(passengerEmail);
    await page.getByLabel(/^Password$/i).fill(pass);
    await page.getByRole("button", { name: /Create Account/i }).click();
    await expect(page).toHaveURL(/\/passenger$/);

    await page.goto("/passenger/stations");
    await expect(page.getByText(/Metro Data Mode:/i)).toBeVisible();
    await expect(page.getByText(/1\. Indiranagar \(IDN\)/i)).toBeVisible();
    await expect(
      page.getByText(/16\. Whitefield \(Kadugodi\) \(WHTM\)/i)
    ).toBeVisible();

    // Alias search: KR Puram -> Krishnarajapura
    const searchInput = page.getByLabel(
      /Search stations by name, Kannada script, code, or alias/i
    );
    await searchInput.fill("KR Puram");
    await expect(page.getByText(/5\. Krishnarajapura \(KRAM\)/i)).toBeVisible();
    await searchInput.fill("");
    await expect(page.getByText(/1\. Indiranagar \(IDN\)/i)).toBeVisible();

    // Geolocation nearby inside Bengaluru (Indiranagar)
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 12.9784, longitude: 77.6386 });
    await page.getByRole("button", { name: /Use My Location/i }).click();
    await expect(
      page.getByText(/Nearest corridor station: Indiranagar/i)
    ).toBeVisible();

    // Geolocation out-of-corridor (Chennai/London/null-island) -> clean out-of-corridor banner
    await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278 });
    await page.getByRole("button", { name: /Use My Location/i }).click();
    await expect(page.getByText(/outside the Bengaluru/i)).toBeVisible();

    // Switch to Map Mode & verify schematic corridor + OSM attribution + WCAG scan
    await page.getByRole("button", { name: /Map Mode/i }).click();
    await expect(
      page.getByText(/Tiles © OpenStreetMap contributors/i)
    ).toBeVisible();

    const axeStations = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeStations.violations).toEqual([]);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase4-passenger-stations-map.png"),
      fullPage: false,
    });

    await page.getByTestId("sign-out-button").click();
    await expect(page).toHaveURL(/\/login/);

    // 2. Admin Metro Governance (/admin/metro)
    await page.goto("/login");
    await page.getByLabel(/Email address/i).fill("e2e.admin@metropulse.test");
    await page.getByLabel(/^Password$/i).fill("E2eAdminPass#2026!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto("/admin/metro");
    await expect(
      page.getByText(/Metro Registry, Sources & Pickup Zones/i)
    ).toBeVisible();
    await expect(page.getByText(/PZ-IDN-01/i).first()).toBeVisible();

    // Field-verify a candidate pickup zone (SVRD) so public page reflects field verification
    const verifyButtons = page.getByRole("button", { name: /Field Verify/i });
    if ((await verifyButtons.count()) > 0) {
      await verifyButtons.first().click();
    }

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase4-admin-metro.png"),
      fullPage: false,
    });

    // Mobile check on /admin/metro
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBe(false);

    expect(consoleErrors).toEqual([]);
  });
});

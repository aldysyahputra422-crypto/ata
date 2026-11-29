import { test as base } from "@playwright/test";

// The catalogue holds real posters with fixed deadlines, so what the screens show depends on the day they are opened.
// Every test therefore opens its page on one frozen day, not on the day CI happens to run. A test that needs another
// moment calls page.clock.setSystemTime() itself. UJI_TANGGAL (YYYY-MM-DD) moves the frozen day, to check other dates.
export const TANGGAL_UJI = process.env.UJI_TANGGAL || "2026-11-21";
const [tahun, bulan, hari] = TANGGAL_UJI.split("-").map(Number);

/** The frozen moment (10:00 device time). Stubs that compute dates outside the browser start from this, not from node's clock. */
export const saatUji = () => new Date(tahun, bulan - 1, hari, 10);

export const test = base.extend<{ jamUji: void }>({
  jamUji: [
    async ({ page }, use) => {
      await page.clock.install({ time: saatUji() });
      await use();
    },
    { auto: true },
  ],
});

export { expect, type Page } from "@playwright/test";

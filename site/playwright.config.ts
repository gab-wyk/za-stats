import { defineConfig, devices } from "@playwright/test";

const base = process.env.BASE_PATH ?? "/za-stats";
// Override when several checkouts run their suites side by side.
const port = Number(process.env.E2E_PORT ?? 4321);

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}${base}/`,
    // Locally, point at an installed Chrome: CHROME_PATH=/usr/bin/google-chrome
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npx astro preview --port ${port}`,
    url: `http://localhost:${port}${base}/`,
    reuseExistingServer: !process.env.CI,
  },
});

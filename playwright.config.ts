import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

const apiEnvironment = {
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://clientsphere:clientsphere_test@localhost:5432/clientsphere_test",
  JWT_SECRET: process.env.JWT_SECRET ?? "test-only-secret-with-at-least-thirty-two-characters",
  WEB_ORIGIN: "http://localhost:3000",
};

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  outputDir: "test-results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "npm run start -w @clientsphere/api",
      url: "http://localhost:4000/health/ready",
      env: apiEnvironment,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: "npm run start -w @clientsphere/web",
      url: "http://localhost:3000",
      env: {
        NODE_ENV: "production",
        PORT: "3000",
        NEXT_PUBLIC_API_URL: "http://localhost:4000",
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});

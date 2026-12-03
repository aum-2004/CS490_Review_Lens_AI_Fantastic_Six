import { defineConfig, devices } from "@playwright/test";

// Start tests/db/response-e2e-server.sh first; the proxy's readiness checks real PostgREST.
export default defineConfig({
  testDir: "./tests/e2e/response-db",
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:3101", ...devices["Desktop Chrome"] },
  webServer: [
    {
      command: "node tests/fixtures/auth-provider.mjs",
      url: "http://127.0.0.1:54329/ready",
      reuseExistingServer: false,
    },
    {
      command: "node tests/fixtures/response-db-proxy.mjs",
      url: "http://127.0.0.1:54330/ready",
      reuseExistingServer: false,
    },
    {
      command: "node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3101",
      url: "http://127.0.0.1:3101",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54330",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "dummy-publishable-key",
        NEXT_TELEMETRY_DISABLED: "1",
        QA_ENABLED: "false",
        INGESTION_ENABLED: "false",
      },
    },
  ],
});

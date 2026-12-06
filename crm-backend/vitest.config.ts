import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgres://crm:crm_test_pw@localhost:5432/crm_test",
      JWT_SECRET: "test-secret-test-secret-test-secret-123456",
      CORS_ORIGINS: "http://localhost:5173",
    },
  },
});

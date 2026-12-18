import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{shared,server,web}/test/**/*.test.{ts,tsx}'],
    // API tests use their own database, so they never touch development data.
    env: {
      PGHOST: '127.0.0.1', PGPORT: '5433', PGUSER: 'recipes', PGPASSWORD: 'dev-only',
      PGDATABASE: 'recipes_test', REGISTRATION: 'invite', AUTH_RATE_LIMIT: '1000', USDA_API_KEY: '',
    },
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
})

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    // Pin ShopDesk's clock so seed data and task expectations are reproducible.
    env: { TOOLSMITH_TODAY: '2026-11-26', TOOLSMITH_TIMEZONE: 'Asia/Kolkata' },
  },
});

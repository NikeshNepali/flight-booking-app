import { defineConfig } from 'vitest/config';

/** Database used by integration tests (created and migrated automatically). */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/flightbooking_test';

const env = {
  NODE_ENV: 'test',
  DUFFEL_MODE: 'test',
  DUFFEL_ACCESS_TOKEN: 'duffel_test_unit_tests_only',
  DUFFEL_WEBHOOK_SECRET: 'whsec_unit_test_secret',
  DATABASE_URL: TEST_DATABASE_URL,
};

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/server.ts', // process entry point: wiring only, exercised by running the app
        'src/db/migrate.ts', // CLI entry point; migrations are applied by the integration setup
        'src/db/migrations/**',
        'src/types/**', // type declarations only
        'src/integrations/duffel/duffel.types.ts',
      ],
      reporter: ['text', 'text-summary', 'html', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      // Fail `npm run test:coverage` if coverage drops noticeably below today's level.
      thresholds: { statements: 95, branches: 80, functions: 95, lines: 95 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          env,
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          env,
          globalSetup: ['tests/integration/globalSetup.ts'],
          setupFiles: ['tests/integration/setup.ts'],
          // Tests share one database, so run files one at a time.
          fileParallelism: false,
        },
      },
    ],
  },
});

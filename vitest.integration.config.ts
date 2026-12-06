import { defineConfig } from 'vitest/config';

/** Slow tests that need FFmpeg and generated fixtures. Run with `npm run spike:ingest`. */
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.integration.test.ts'],
    environment: 'node',
    testTimeout: 300_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});

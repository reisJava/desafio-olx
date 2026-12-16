import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

process.env.TEST_DATABASE_URL ??= 'postgres://ads:ads@localhost:5433/ads_test';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globalSetup: ['test/global-setup.ts'],
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL, API_TOKEN: 'test-token' },
    fileParallelism: false,
  },
});

import { defineConfig } from 'vitest/config';
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['tests/**/*.test.js', 'tests/**/*.test.jsx'],
    testTimeout: 20000,
    hookTimeout: 60000,
    pool: 'forks',
    globalSetup: ['tests/global-setup.js'],
  },
});

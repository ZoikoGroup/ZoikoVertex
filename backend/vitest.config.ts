import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    // Vitest 4 no longer skips build output by default — without this it runs the
    // stale compiled copies in dist/test/*.js, which fail to load (CommonJS require).
    exclude: [...configDefaults.exclude, 'dist/**'],
  },
});

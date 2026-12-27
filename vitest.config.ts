import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  test: {
    // Web tests opt into jsdom per file with `// @vitest-environment jsdom` (deps arrive in B5).
    environment: 'node',
    include: [
      'src/shared/tests/**/*.test.{ts,tsx}',
      'tests/**/*.test.{ts,tsx}',
      'src/api/**/*.test.{ts,tsx}',
      'src/web/**/*.test.{ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
    passWithNoTests: true,
  },
});

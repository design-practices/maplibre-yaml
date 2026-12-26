import { defineConfig } from 'vitest/config';
import { packageVersionDefines } from './package-versions.config';

export default defineConfig({
  define: packageVersionDefines,
  test: {
    globals: true,
    environment: 'node',
    // Many of these tests spawn the built CLI as a child process (several per
    // test for the exit-code checks), which takes seconds on a CI runner or a
    // loaded box, so vitest's 5 s default timed them out spuriously (ml-kw0r).
    testTimeout: 30_000,
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/cli.ts',           // Entry point
        'src/index.ts',         // Exports
        'src/types.ts',         // Type definitions
        'src/**/*.d.ts',        // Type definitions
        'src/templates/**',     // Template files
        'src/commands/**',      // CLI commands (tested via integration)
        'src/preview/**',       // Preview server (tested via integration)
        'src/lib/watcher.ts',   // File watcher (tested via integration)
        'src/lib/logger.ts',    // Logger wrapper
        'src/lib/config-loader.ts', // Config loader (tested via integration)
        'src/lib/template-engine.ts', // Template engine (tested via init command)
        'src/lib/cache.ts',     // Cache (tested via integration)
        'src/lib/formatter-vscode.ts', // VSCode formatter (tested via integration)
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});

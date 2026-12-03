/**
 * @file Validate command implementation
 */

import { defineCommand, type ArgsDef } from 'citty';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import consola from 'consola';
import pc from 'picocolors';
import { validateFile, validateFilesParallel } from '../lib/validator.js';
import { formatHuman, formatJSON } from '../lib/formatter.js';
import { formatSARIF } from '../lib/sarif-formatter.js';
import { formatVSCode } from '../lib/formatter-vscode.js';
import { createWatcher, formatWatchEvent } from '../lib/watcher.js';
import { loadProjectConfig, mergeConfig } from '../lib/config-loader.js';
import { logger } from '../lib/logger.js';
import { resolveTargets, isGlobPattern } from '../lib/glob.js';
import { relative } from 'pathe';
import { createProgress } from '../lib/progress.js';
import { validateWithCache } from '../lib/cache.js';
import { EXIT_CODES } from '../types.js';

// Get version from package.json (same lazy-read mechanism as cli.ts:
// the compiled chunk lives in dist/, package.json at the package root)
const packageJsonPath = join(dirname(fileURLToPath(import.meta.url)), '../package.json');
let cachedVersion: string | undefined;
function getVersion(): string {
  cachedVersion ??= JSON.parse(readFileSync(packageJsonPath, 'utf-8')).version as string;
  return cachedVersion;
}

/**
 * Whether we are running in a CI environment.
 *
 * @remarks
 * Most CI providers set `CI=true` (or `1`). We treat any set value other than
 * the explicit falsy strings `""`, `"0"`, `"false"`, `"no"`, and `"off"` as CI
 * (decision D9). The comparison is case-insensitive so `CI=False`/`CI=No` are
 * correctly treated as *not* in CI.
 */
const CI_FALSY_VALUES = new Set(['', '0', 'false', 'no', 'off']);
export function isRunningInCI(): boolean {
  const ci = process.env.CI;
  return ci !== undefined && !CI_FALSY_VALUES.has(ci.toLowerCase());
}

const VALIDATE_ARGS = {
  patterns: {
    type: 'positional',
    required: true,
    description: 'One or more file paths or glob patterns (all are validated)',
  },
  format: {
    type: 'string',
    alias: 'f',
    description: 'Output format: human, json, sarif, vscode',
  },
  strict: {
    type: 'boolean',
    // No default: distinguishes an explicit `--strict` (true) / `--no-strict`
    // (false) from "unset" (undefined), so CI can promote warnings by default
    // while `--no-strict` still overrides it. (decision D9)
    description: 'Treat warnings as errors (default: on in CI, use --no-strict to disable)',
  },
  'strict-deprecations': {
    type: 'boolean',
    default: false,
    description: 'Also treat deprecation warnings as errors (exempt from --strict by default)',
  },
  watch: {
    type: 'boolean',
    alias: 'w',
    default: false,
    description: 'Watch for changes and re-validate',
  },
  verbose: {
    type: 'boolean',
    default: false,
    description: 'List the JSON and TOML files a folder search skipped because they are not map or story documents',
  },
  resolve: {
    type: 'boolean',
    default: false,
    description:
      'Read the STAC catalogs that stac: sources name and report a source that does not resolve, or resolves to an asset its type cannot read, as an error (validation is offline without this)',
  },
} satisfies ArgsDef;

/**
 * A path relative to where the command ran, as the docs show
 * (`✓ my-map.yaml`), unless the file is outside that folder.
 */
function displayFile(file: string): string {
  const rel = relative(process.cwd(), file);
  return rel.startsWith('..') ? file : rel;
}

export const validateCommand = defineCommand({
  meta: {
    name: 'validate',
    description: 'Validate map and story documents (YAML, JSON or TOML)',
  },
  args: VALIDATE_ARGS,
  async run({ args, rawArgs }) {
    // Load project config
    const projectConfig = await loadProjectConfig();

    // Merge CLI args with project config: an explicit flag wins, then the
    // project config, then citty's defaults (ml-dpe).
    const mergedArgs = projectConfig?.validate
      ? mergeConfig(args, projectConfig.validate, { rawArgs, definitions: VALIDATE_ARGS })
      : args;

    const {
      patterns,
      format,
      strict,
      'strict-deprecations': strictDeprecations,
      watch: watchMode,
      verbose,
      resolve: resolveStac,
    } = mergedArgs;
    // --resolve (R19): the one way validate reaches the network, and only
    // when asked; every validateFile call below carries it.
    const fileOptions = { resolve: resolveStac === true };
    const validateOne = (file: string) => validateFile(file, fileOptions);

    // Strict resolution (decision D9): an explicit `--strict`/`--no-strict`
    // always wins; otherwise warnings are promoted to errors when running in CI.
    const strictMode =
      strict === true
        ? true
        : strict === false
          ? false
          : isRunningInCI();

    // Every positional argument is a target (ml-aot.31). citty binds only the
    // first to `patterns`; the full list — including what an unquoted shell
    // glob expands to — is in `args._`.
    const positionals: Array<string | number> =
      Array.isArray(args._) && args._.length > 0 ? args._ : [patterns];

    // Resolve each file/folder/glob to files, remembering any that matched
    // nothing and any the project's ignorePatterns excluded
    let files: string[];
    let unmatched: string[];
    let ignored: string[];
    let skipped: string[];
    let emptyFolders: string[];
    try {
      ({ files, unmatched, ignored, skipped, emptyFolders } = await resolveTargets(positionals, {
        ignore: projectConfig?.validate?.ignorePatterns,
      }));
    } catch (error) {
      consola.error('Failed to resolve patterns:', error);
      process.exit(EXIT_CODES.FILE_NOT_FOUND);
    }

    // Machine-readable formats keep stdout parseable; notices go to stderr.
    const machineFormat = format === 'json' || format === 'sarif';
    const say = machineFormat ? console.error : console.log;
    function reportUnmatched() {
      for (const u of unmatched) {
        // A plain path (no * ? [ { ) is a file that isn't there; a pattern
        // is one that found nothing (ml-aot.54).
        say(
          isGlobPattern(u)
            ? pc.red(`✗ No files match ${JSON.stringify(u)}`) + pc.dim(' (check the pattern)')
            : pc.red(`✗ File not found: ${u}`) + pc.dim(' (check the path and spelling)')
        );
      }
      for (const i of ignored) {
        say(pc.dim(`- Skipped ${i}: excluded by validate.ignorePatterns in your maplibre-yaml config`));
      }
      for (const folder of emptyFolders) {
        say(
          pc.red(`✗ No map or story documents found in ${folder}`) +
            pc.dim(
              ' (looked for .yaml and .yml files, and .json and .toml files that declare a map or story' +
                (skipped.length > 0 && !verbose ? '; --verbose lists the files skipped)' : ')')
            )
        );
      }
      if (verbose && skipped.length > 0) {
        for (const s of skipped) {
          say(pc.dim(`- Skipped ${displayFile(s)}: not a map or story document`));
        }
        say(pc.dim(`- Skipped ${skipped.length} JSON or TOML file(s) that are not map or story documents`));
      }
    }

    if (files.length === 0) {
      reportUnmatched();
      process.exit(EXIT_CODES.FILE_NOT_FOUND);
    }

    // Define validation function
    async function runValidation() {
      try {
        // Validate with progress for large sets
        let results;

        if (files.length > 10 && format !== 'json' && format !== 'sarif') {
          const progress = createProgress({ total: files.length, label: 'Validating' });
          results = [];

          for (const file of files) {
            // Use cache in watch mode for better performance
            const result = watchMode
              ? await validateWithCache(file, validateOne)
              : await validateOne(file);
            results.push(result);
            progress.update();
          }

          progress.done(`Validated ${files.length} files`);
        } else {
          // Use cache in watch mode
          if (watchMode) {
            results = await Promise.all(
              files.map(file => validateWithCache(file, validateOne))
            );
          } else {
            results = await validateFilesParallel(files, 10, fileOptions);
          }
        }

        // Apply strict mode (explicit flag or CI default; see strictMode above).
        // Deprecations are exempt unless --strict-deprecations: promoting them
        // would hard-fail every existing user of a newly-deprecated field on
        // the release that deprecates it, which defeats the warning window.
        // Unimplemented-field warnings are NEVER promoted: the document is
        // not wrong, the engine is behind (ml-tfd.8). Nor are notes, which
        // only explain how a valid value is read.
        if (strictMode || strictDeprecations) {
          const shouldPromote = (w: { kind?: string }) =>
            w.kind === 'unimplemented' || w.kind === 'note'
              ? false
              : w.kind === 'deprecation'
                ? strictDeprecations
                : strictMode;

          for (const r of results) {
            const promoted = r.warnings.filter(shouldPromote);
            if (promoted.length > 0) {
              r.valid = false;
              r.errors.push(...promoted.map(w => ({ ...w, severity: 'error' as const })));
              r.warnings = r.warnings.filter(w => !shouldPromote(w));
            }
          }
        }

        // Format output
        let output: string;
        switch (format) {
          case 'json':
            output = formatJSON(results);
            break;
          case 'sarif':
            output = formatSARIF(results, getVersion());
            break;
          case 'vscode':
            output = formatVSCode(results);
            break;
          default:
            output = formatHuman(results.map((r) => ({ ...r, file: displayFile(r.file) })));
        }
        console.log(output);
        reportUnmatched();

        // In watch mode, don't exit
        if (!watchMode) {
          const hasErrors = results.some(r => !r.valid);
          process.exit(
            hasErrors
              ? EXIT_CODES.VALIDATION_ERROR
              : unmatched.length > 0 || emptyFolders.length > 0
                ? EXIT_CODES.FILE_NOT_FOUND
                : EXIT_CODES.SUCCESS
          );
        }
      } catch (error) {
        if (watchMode) {
          consola.error('Validation failed:', error);
        } else {
          consola.error('Validation failed:', error);
          process.exit(EXIT_CODES.UNKNOWN_ERROR);
        }
      }
    }

    // Initial validation
    await runValidation();

    // Start watch mode if enabled
    if (watchMode) {
      logger.info(`\nWatching for changes... ${pc.dim('(Ctrl+C to stop)')}\n`);

      const watcher = createWatcher({
        patterns: files,
        onChange: (path) => {
          console.log(formatWatchEvent('change', path));
          // runValidation reports its own failures; in watch mode it never rejects.
          void runValidation();
        },
        onError: (error) => {
          logger.error('Watch error:', error.message);
        },
      });

      // Handle graceful shutdown. A watcher that fails to close is reported
      // and the process still exits, rather than an unhandled rejection.
      const shutdown = async () => {
        logger.info('\nStopping watch mode...');
        await watcher.close();
        process.exit(0);
      };
      const onSignal = () => {
        shutdown().catch((error) => {
          consola.error('Failed to stop watch mode:', error);
          process.exit(EXIT_CODES.UNKNOWN_ERROR);
        });
      };

      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);

      // Keep process alive
      await new Promise(() => {});
    }
  },
});

/**
 * @file Preview command implementation
 */

import { defineCommand, type ArgsDef } from 'citty';
import { existsSync } from 'node:fs';
import { resolve } from 'pathe';
import { loadProjectConfig, mergeConfig } from '../lib/config-loader.js';
import { logger, error } from '../lib/logger.js';
import { EXIT_CODES } from '../types.js';

const PREVIEW_ARGS = {
  config: {
    type: 'positional',
    required: true,
    description: 'Path to a map or story document (YAML, JSON or TOML)',
  },
  port: {
    type: 'string',
    default: '3000',
    description: 'Port to run the server on',
  },
  open: {
    type: 'boolean',
    default: true,
    // citty lists a default-true flag only as `--no-open`, next to this
    // text, so it describes the negative (ml-aot.54).
    description: "Don't open the browser (by default preview opens it)",
  },
  debug: {
    type: 'boolean',
    default: false,
    description: 'Show debug panel',
  },
  'protomaps-key': {
    type: 'string',
    description:
      "Protomaps API key for a basemap that leaves it to the page (mapStyle: { flavor: … } with neither key: nor pmtiles:). " +
      'Default: the PROTOMAPS_KEY environment variable, which keeps the key out of your shell history',
  },
  'google-maps-key': {
    type: 'string',
    description:
      'Google Maps key for Google Photorealistic 3D Tiles (a 3d-tiles source with provider: google and no key:). ' +
      'Default: the GOOGLE_MAPS_KEY environment variable, which keeps the key out of your shell history',
  },
} satisfies ArgsDef;

/**
 * The page's Protomaps key for the preview (ml-wvt): `--protomaps-key`, else
 * the `PROTOMAPS_KEY` environment variable — so the key need not be typed
 * into the shell's history.
 */
export function protomapsKeyFor(
  args: { 'protomaps-key'?: string },
  env: Record<string, string | undefined> = process.env
): string | undefined {
  return args['protomaps-key']?.trim() || env.PROTOMAPS_KEY?.trim() || undefined;
}

/**
 * The page's Google Maps key for the preview (ml-3mwb.7.17): `--google-maps-key`,
 * else the `GOOGLE_MAPS_KEY` environment variable, as {@link protomapsKeyFor}.
 */
export function googleMapsKeyFor(
  args: { 'google-maps-key'?: string },
  env: Record<string, string | undefined> = process.env
): string | undefined {
  return args['google-maps-key']?.trim() || env.GOOGLE_MAPS_KEY?.trim() || undefined;
}

export const previewCommand = defineCommand({
  meta: {
    name: 'preview',
    description: 'Start a local preview server with hot reload',
  },
  args: PREVIEW_ARGS,
  async run({ args, rawArgs }) {
    // Load project config
    const projectConfig = await loadProjectConfig();

    // A flag on the command line wins, then the project config's preview:,
    // then the defaults above. citty has already filled those defaults in,
    // so pass the raw args to tell a typed flag from a default (ml-dpe).
    // Note: port from config file is number, from CLI is string
    const mergedArgs = projectConfig?.preview
      ? mergeConfig(
          args,
          {
            ...projectConfig.preview,
            port: projectConfig.preview.port?.toString(),
          },
          { rawArgs, definitions: PREVIEW_ARGS }
        )
      : args;

    const { config, port, open, debug } = mergedArgs;
    const configPath = resolve(config);

    // Check file exists
    if (!existsSync(configPath)) {
      error('File not found: ' + config);
      process.exit(EXIT_CODES.FILE_NOT_FOUND);
    }

    try {
      // Lazy load the preview server (includes heavy Vite dependency)
      const { createPreviewServer } = await import('../preview/server.js');

      const protomapsKey = protomapsKeyFor(args);
      const googleMapsKey = googleMapsKeyFor(args);
      const server = await createPreviewServer(configPath, {
        port: parseInt(port, 10),
        open,
        debug,
        ...(protomapsKey ? { protomapsKey } : {}),
        ...(googleMapsKey ? { googleMapsKey } : {}),
      });

      await server.start();

      // Handle graceful shutdown. A server that fails to stop is reported
      // and the process still exits, rather than an unhandled rejection.
      const shutdown = async () => {
        logger.info('Shutting down preview server...');
        await server.stop();
        process.exit(0);
      };
      const onSignal = () => {
        shutdown().catch((err) => {
          error('Failed to stop preview server', err as Error);
          process.exit(EXIT_CODES.UNKNOWN_ERROR);
        });
      };

      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);

    } catch (err) {
      error('Failed to start preview server', err as Error);
      process.exit(EXIT_CODES.UNKNOWN_ERROR);
    }
  },
});

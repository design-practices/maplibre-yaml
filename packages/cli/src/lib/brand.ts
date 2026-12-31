/**
 * @file The CLI's name, wherever a user can observe it (ml-0vdf.8)
 *
 * @description
 * The command's name, the config files it looks for and the tool identity
 * it writes into SARIF reports all read from here, so the rename to the
 * framework's next name (ADR-002; checklist rows 3d and 3e in
 * `docs/plans/2026-12-28-002-package-map-and-upstream.md` §10) changes
 * these constants, not the commands. The CLI does not import core's
 * internals, so it keeps its own copy of the few values it needs; until the
 * rename every value is exactly what it was before this file existed.
 *
 * At the rename: {@link CLI_NAME} flips; {@link CONFIG_FILES} gains the new
 * `<name>.config.*` names first and keeps the old ones (an existing
 * project's config file keeps being found); {@link REPOSITORY_URL} follows
 * the repository's rename.
 */

/** The command's name: citty's `meta.name`, the SARIF tool `name`. */
export const CLI_NAME = 'maplibre-yaml';

/** The repository, as the SARIF tool's `informationUri`. */
export const REPOSITORY_URL = 'https://github.com/design-practices/maplibre-yaml';

/** The project config file's name without its extension (`maplibre-yaml.config`). */
export const CONFIG_FILE_STEM = `${CLI_NAME}.config`;

/** The project config file as JSON, the one `mlym init` scaffolds and the glob reads. */
export const PROJECT_CONFIG_FILE = `${CONFIG_FILE_STEM}.json`;

/**
 * The config files the loader looks for in the working directory, in
 * order; the first that exists wins.
 */
export const CONFIG_FILES: readonly string[] = ['js', 'mjs', 'json', 'yaml', 'yml'].map(
  (ext) => `${CONFIG_FILE_STEM}.${ext}`
);

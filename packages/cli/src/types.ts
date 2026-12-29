/**
 * Shared types for the CLI
 */

export interface ValidationError {
  path: string;
  message: string;
  line?: number;
  column?: number;
  severity: 'error' | 'warning' | 'note';
  /**
   * Carried through from the parser. Deprecations are exempt from strict
   * promotion unless `--strict-deprecations`, so this must survive the
   * mapping into CLI shape or the exemption silently stops working.
   * `resolve` marks an error from `--resolve` (a `stac:` source whose
   * catalog could not be read, or names an asset the source cannot read).
   */
  kind?: 'deprecation' | 'unimplemented' | 'note' | 'resolve';
}

export interface ValidationResult {
  file: string;
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
}

export interface ValidateOptions {
  json?: boolean;
  sarif?: boolean;
  strict?: boolean;
  watch?: boolean;
}

export interface PreviewOptions {
  port?: number;
  open?: boolean;
  debug?: boolean;
  /** The page's Protomaps key (`--protomaps-key`, ml-wvt), as `protomaps-key` on the map's container. */
  protomapsKey?: string;
  /** The page's Google Maps key (`--google-maps-key`, ml-3mwb.7.17), as `google-maps-key` on the map's container. */
  googleMapsKey?: string;
}

export type ExitCode = 0 | 1 | 2 | 3 | 4;

export const EXIT_CODES = {
  SUCCESS: 0 as ExitCode,
  VALIDATION_ERROR: 1 as ExitCode,
  FILE_NOT_FOUND: 2 as ExitCode,
  YAML_SYNTAX_ERROR: 3 as ExitCode,
  UNKNOWN_ERROR: 4 as ExitCode,
};

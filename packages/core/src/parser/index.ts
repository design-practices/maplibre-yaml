/**
 * @file Parser module exports
 * @module @maplibre-yaml/core/parser
 *
 * @description
 * This module exports the YAML parser and related utilities for parsing and
 * validating MapLibre YAML configuration files.
 *
 * @example
 * ```typescript
 * import { YAMLParser } from '@maplibre-yaml/core/parser';
 *
 * const block = YAMLParser.parseMapBlock(yamlString);
 * ```
 */

// `classify:` and the source checks, registered at import (ml-7qa.5 U2), so
// the synchronous YAMLParser reads every document, as before.
import '../extensions-eager';

export { YAMLParser, safeParseAny, MULTI_PAGE_MESSAGE } from './yaml-parser';
// The canonical parse options + `!html` tag — the single source of truth a
// consumer parsing YAML itself imports rather than re-declaring (which drifts).
export { YAML_PARSE_OPTIONS, htmlTag } from './yaml-parser';
// A parsed document as `config` attribute text that reads back whole (an
// open-longitude maxBounds does not survive JSON.stringify, ml-vwz).
export { serializeDocument } from './serialize-document';
// The path to show a reader before a message (chapter problems name the
// chapter in the message instead): for error cards, CLIs, editors.
export { displayPath } from './validation-utils';
export type { ParseError, ParseErrorCode, ParseResult, SafeParseAnyResult, RefScope } from './yaml-parser';
// The normalizations every document gets before validation (root `$schema`,
// nested `locale` tables, dates), for a value parsed elsewhere: an Astro
// content-collection entry, a value a host built.
export { normalizeDocumentValue } from './normalize';
export type { NormalizedValue } from './normalize';
// The front door for document text in YAML, JSON or TOML: detects the
// format and words every error for it.
export { parseDocumentText, stripBom } from './document-text';
// A document's raw value in YAML, JSON or TOML, read with the same format
// detection, wording and guards, but not validated or normalized (Astro's
// `loadYAML`). Never imported by the elements.
export { readDocumentValue } from './document-value';
export type { ReadDocumentValueOptions, DocumentValueResult } from './document-value';
// Whether JSON or TOML text is a map or story document, judged from the text
// (the rule `mlym validate` picks a folder's .json and .toml files by).
export { looksLikeDocumentText } from './document-marks';
// Integers past 2^53 in YAML or JSON text, which read as other digits:
// tooling only (`mlym validate`); the elements don't import it, so the CDN
// entry doesn't carry it. TOML's warn in every parse.
export { bigIntegerWarnings } from './big-integers';
export type { ValidationWarning } from './validation-utils';
export type {
  DocumentFormat,
  DocumentKind,
  DocumentSignals,
  ParseDocumentTextOptions,
  FormattedParseResult,
  DocumentTextResult,
} from './document-text';
// Note: MapBlock, ScrollytellingBlock types are exported from ./schemas

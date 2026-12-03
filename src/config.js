// -----------------------------------------------------------------------------
// Integration configuration.
//
// Filled in by the user in Gladys, from the `config_schema` of
// `gladys-assistant-integration.json`. This module provides the defaults and
// normalizes the received object, so the rest of the code never deals with
// `undefined` or with numbers typed as strings.
// -----------------------------------------------------------------------------

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest (checked by test/manifest.test.js).
export const DEFAULT_CONFIG = {
  // Station names, separated by ";" (or "," / line breaks).
  stops: '',
  // Line names to keep (empty: every line of the stations).
  lines: '',
  // Delay, in minutes, from which the `departure_delayed` trigger fires.
  delay_threshold: 5,
  // Seconds between two refreshes of the real-time data.
  refresh_interval: 60,
};

export const REFRESH_INTERVAL_BOUNDS = { min: 30, max: 600 };
export const DELAY_THRESHOLD_BOUNDS = { min: 1, max: 60 };

/** Split a list typed by the user: "Théâtre des Arts; Boulingrin". */
export function splitList(value) {
  return String(value ?? '')
    .split(/[;,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function boundedNumber(value, fallback, { min, max }) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    stops: splitList(raw.stops ?? DEFAULT_CONFIG.stops),
    lines: splitList(raw.lines ?? DEFAULT_CONFIG.lines),
    delay_threshold: boundedNumber(
      raw.delay_threshold,
      DEFAULT_CONFIG.delay_threshold,
      DELAY_THRESHOLD_BOUNDS,
    ),
    refresh_interval: boundedNumber(
      raw.refresh_interval,
      DEFAULT_CONFIG.refresh_interval,
      REFRESH_INTERVAL_BOUNDS,
    ),
  };
}

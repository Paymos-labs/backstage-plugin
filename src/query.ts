export type QueryParamValue =
  | string
  | number
  | readonly (string | number)[]
  | null
  | undefined;

export type QueryParamsInput = Record<string, QueryParamValue> | URLSearchParams;

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/**
 * RFC 3986 percent-encoding (also encodes `!`, `'`, `(`, `)`, `*`).
 */
export function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Encodes a single URI path segment using RFC 3986 rules (`encodeURIComponent` + reserved sub-delims).
 */
export function encodePathSegment(value: string): string {
  return rfc3986Encode(value);
}

function normalizeQueryScalar(value: unknown, key: string): string {
  if (typeof value === "string") {
    if (value === "" || CONTROL_CHARS_RE.test(value)) {
      throw new TypeError(`Invalid Paymos query filter value for: ${key}`);
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Paymos query filter must be a finite number for: ${key}`);
    }
    return String(value);
  }
  throw new TypeError(`Paymos query filter must be a string or finite number for: ${key}`);
}

/**
 * Builds a canonical Paymos query string with RFC 3986 encoding, sorted keys,
 * sorted repeated values, and a leading `?` when non-empty.
 */
export function canonicalizeQuery(params: QueryParamsInput): string {
  const parts: string[] = [];

  if (params instanceof URLSearchParams) {
    const grouped = new Map<string, string[]>();
    for (const [key, value] of params.entries()) {
      if (key === "" || CONTROL_CHARS_RE.test(key)) {
        throw new TypeError("Paymos query parameter name must be non-empty without control characters.");
      }
      if (CONTROL_CHARS_RE.test(value)) {
        throw new TypeError(`Paymos query parameter contains control characters: ${key}`);
      }
      const list = grouped.get(key);
      if (list) {
        list.push(value);
      } else {
        grouped.set(key, [value]);
      }
    }
    for (const key of [...grouped.keys()].sort()) {
      const values = [...grouped.get(key)!].sort();
      for (const value of values) {
        if (value === "") {
          throw new TypeError(`Invalid empty Paymos query filter value for: ${key}`);
        }
        parts.push(`${rfc3986Encode(key)}=${rfc3986Encode(value)}`);
      }
    }
    return parts.length === 0 ? "" : `?${parts.join("&")}`;
  }

  for (const key of Object.keys(params).sort()) {
    if (key === "" || CONTROL_CHARS_RE.test(key)) {
      throw new TypeError("Paymos query parameter name must be non-empty without control characters.");
    }
    const raw = params[key];
    if (raw === undefined || raw === null) continue;
    const values = Array.isArray(raw)
      ? raw.map((item) => normalizeQueryScalar(item, key)).sort()
      : [normalizeQueryScalar(raw, key)];
    if (values.length === 0) {
      throw new TypeError(`Paymos query filter cannot be empty: ${key}`);
    }
    for (const value of values) {
      parts.push(`${rfc3986Encode(key)}=${rfc3986Encode(value)}`);
    }
  }

  return parts.length === 0 ? "" : `?${parts.join("&")}`;
}

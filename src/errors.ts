import type { PaymosProblemDetails, PaymosProblemErrorItem } from "./types.js";

const PAYMOS_ERROR_BRAND = Symbol.for("@paymos/backstage-plugin/PaymosError");
const PAYMOS_CONFIG_ERROR_BRAND = Symbol.for("@paymos/backstage-plugin/PaymosConfigurationError");
const PAYMOS_ANNOTATION_ERROR_BRAND = Symbol.for("@paymos/backstage-plugin/PaymosAnnotationError");
const PAYMOS_RESPONSE_ERROR_BRAND = Symbol.for("@paymos/backstage-plugin/PaymosResponseError");
const PAYMOS_API_ERROR_BRAND = Symbol.for("@paymos/backstage-plugin/PaymosApiError");

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/(?<![A-Za-z0-9])(?:pk|rk)_(?:live|test)_[A-Za-z0-9_-]+/g, "[redacted-key]"],
  [/(?<![A-Za-z0-9])(?:sk|whsec)_[A-Za-z0-9_-]+/g, "[redacted-secret]"],
  [/HMAC-SHA256\s+["']?[^\s,;,"']+["']?/gi, "HMAC-SHA256 [redacted]"],
  [/Bearer\s+["']?[^\s,;,"']+["']?/gi, "Bearer [redacted]"],
  [/(?<![A-Za-z0-9])v1=[0-9a-fA-F]{16,}/g, "v1=[redacted]"],
];

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]+/g;
const MAX_SANITIZED_ERROR_LENGTH = 240;

function hasBrand(value: unknown, brand: symbol): boolean {
  return typeof value === "object" && value !== null && Reflect.get(value, brand) === true;
}

/**
 * Strips control characters, truncates overly verbose responses, and redacts
 * accidental key/secret fragments so sensitive values never leak into Backstage UI errors.
 */
export function sanitizeErrorText(input: unknown): string {
  if (typeof input !== "string") {
    return "";
  }
  let clean = input.replace(CONTROL_CHAR_RE, " ").trim();
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    clean = clean.replace(pattern, replacement);
  }
  if (clean.length > MAX_SANITIZED_ERROR_LENGTH) {
    return `${clean.slice(0, MAX_SANITIZED_ERROR_LENGTH - 1)}…`;
  }
  return clean;
}

export class PaymosError extends Error {
  readonly [PAYMOS_ERROR_BRAND] = true;

  constructor(message: string) {
    super(sanitizeErrorText(message));
    this.name = new.target.name;
  }

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this === PaymosError) {
      return hasBrand(value, PAYMOS_ERROR_BRAND);
    }
    return Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

export class PaymosConfigurationError extends PaymosError {
  readonly [PAYMOS_CONFIG_ERROR_BRAND] = true;

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this === PaymosConfigurationError) {
      return hasBrand(value, PAYMOS_CONFIG_ERROR_BRAND);
    }
    return Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

export class PaymosAnnotationError extends PaymosError {
  readonly [PAYMOS_ANNOTATION_ERROR_BRAND] = true;

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this === PaymosAnnotationError) {
      return hasBrand(value, PAYMOS_ANNOTATION_ERROR_BRAND);
    }
    return Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

export class PaymosResponseError extends PaymosError {
  readonly [PAYMOS_RESPONSE_ERROR_BRAND] = true;

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this === PaymosResponseError) {
      return hasBrand(value, PAYMOS_RESPONSE_ERROR_BRAND);
    }
    return Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

export interface PaymosApiErrorInit {
  readonly status: number;
  readonly message: string;
  readonly problem?: PaymosProblemDetails | null;
  readonly retryAfterSeconds?: number | null;
}

/**
 * Sanitized API error thrown by `PaymosApiClient`.
 * Deliberately omits raw HTTP response headers, unsanitized cause objects, and raw payload text so
 * cookies, tokens, or proxy auth headers are never exposed to browser components.
 */
export class PaymosApiError extends PaymosError {
  readonly [PAYMOS_API_ERROR_BRAND] = true;
  readonly status: number;
  readonly code: string | undefined;
  readonly title: string | undefined;
  readonly detail: string | undefined;
  readonly field: string | null | undefined;
  readonly errors: readonly PaymosProblemErrorItem[];
  readonly traceId: string | undefined;
  readonly retryAfterSeconds: number | null;

  constructor(init: PaymosApiErrorInit) {
    super(typeof init.message === "string" ? init.message : "Paymos proxy request failed.");
    this.status = init.status;
    this.code =
      typeof init.problem?.code === "string" ? sanitizeErrorText(init.problem.code) : undefined;
    this.title =
      typeof init.problem?.title === "string" ? sanitizeErrorText(init.problem.title) : undefined;
    this.detail =
      typeof init.problem?.detail === "string" ? sanitizeErrorText(init.problem.detail) : undefined;
    this.field =
      init.problem?.field === null
        ? null
        : typeof init.problem?.field === "string"
          ? sanitizeErrorText(init.problem.field)
          : undefined;
    this.errors = sanitizeProblemErrors(init.problem?.errors);
    this.traceId =
      typeof init.problem?.trace_id === "string"
        ? sanitizeErrorText(init.problem.trace_id)
        : undefined;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this === PaymosApiError) {
      return hasBrand(value, PAYMOS_API_ERROR_BRAND);
    }
    return Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

function sanitizeProblemErrors(
  rawErrors: readonly PaymosProblemErrorItem[] | undefined,
): readonly PaymosProblemErrorItem[] {
  if (!Array.isArray(rawErrors)) {
    return [];
  }
  const out: PaymosProblemErrorItem[] = [];
  for (const item of rawErrors) {
    if (!item || typeof item !== "object") continue;
    const code = typeof item.code === "string" ? sanitizeErrorText(item.code) : "";
    const message = typeof item.message === "string" ? sanitizeErrorText(item.message) : "";
    const field =
      item.field === null
        ? null
        : typeof item.field === "string"
          ? sanitizeErrorText(item.field)
          : undefined;
    if (code !== "" || message !== "") {
      out.push(field === undefined ? { code, message } : { code, field, message });
    }
  }
  return out;
}

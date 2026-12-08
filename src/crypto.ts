import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  MAX_WEBHOOK_TOLERANCE_SECONDS,
  MIN_WEBHOOK_TOLERANCE_SECONDS,
  PAYMOS_TIMESTAMP_HEADER,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
} from "./constants.js";
import { canonicalizeQuery, type QueryParamsInput } from "./query.js";

export interface SignPaymosRequestInput {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly timestamp?: string | number;
  readonly method: string;
  readonly path: string;
  readonly query?: string | QueryParamsInput;
  readonly body?: string | Uint8Array;
}

export interface SignedPaymosRequest {
  readonly timestamp: string;
  readonly path: string;
  readonly query: string;
  readonly bodyHash: string;
  readonly stringToSign: string;
  readonly signature: string;
  readonly authorization: string;
  readonly headers: {
    readonly Authorization: string;
    readonly [PAYMOS_TIMESTAMP_HEADER]: string;
  };
}

export interface ParsedWebhookHeader {
  readonly timestamp: number;
  readonly signatures: readonly string[];
}

export interface VerifyPaymosWebhookInput {
  /** Primary webhook signing secret (`whsec_*`), or multiple candidate secrets during rotation. */
  readonly secret: string | readonly string[] | undefined | null;
  /** Optional previous webhook secret during a rotation grace period. */
  readonly previousSecret?: string | undefined | null;
  readonly signatureHeader: string | undefined | null;
  readonly rawBody: string | Uint8Array;
  readonly nowSeconds?: number;
  readonly toleranceSeconds?: number;
}

export type WebhookVerificationFailureReason =
  | "empty_secret"
  | "invalid_tolerance"
  | "invalid_timestamp"
  | "malformed_header"
  | "timestamp_skew"
  | "signature_mismatch";

export type PaymosWebhookVerificationResult =
  | {
      readonly valid: true;
      readonly timestamp: number;
      readonly matchedSignature: string;
      readonly matchedIndex: number;
      readonly matchedSecretIndex: number;
      readonly signatureCount: number;
      readonly skewSeconds: number;
    }
  | {
      readonly valid: false;
      readonly reason: WebhookVerificationFailureReason;
      readonly message: string;
      readonly timestamp?: number;
      readonly skewSeconds?: number;
    };

export interface BuildWebhookSignatureHeaderInput {
  readonly secret: string;
  readonly timestamp: number;
  readonly rawBody: string | Uint8Array;
  readonly secondarySecret?: string;
}

const textEncoder = new TextEncoder();
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const INVALID_API_KEY_RE = /[\u0000-\u001f\u007f\s:]/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const UNIX_TIMESTAMP_RE = /^[1-9]\d{0,11}$/;
const LOWER_HEX_64_RE = /^[0-9a-f]{64}$/;
const PRINTABLE_ASCII_QUERY_RE = /^[\x21-\x7e]+$/;
const MAX_WEBHOOK_HEADER_LENGTH = 2048;
const MAX_WEBHOOK_SIGNATURES = 16;

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is required.");
  }
  return subtle;
}

function toBytes(input: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof input === "string") {
    const encoded = textEncoder.encode(input);
    const out = new Uint8Array(encoded.byteLength);
    out.set(encoded);
    return out;
  }
  if (input instanceof Uint8Array) {
    const out = new Uint8Array(input.byteLength);
    out.set(input);
    return out;
  }
  throw new TypeError("Input must be a string or Uint8Array.");
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!LOWER_HEX_64_RE.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const chunk = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      BASE64_ALPHABET[(chunk >>> 18) & 63]! +
      BASE64_ALPHABET[(chunk >>> 12) & 63]! +
      BASE64_ALPHABET[(chunk >>> 6) & 63]! +
      BASE64_ALPHABET[chunk & 63]!;
  }
  const remaining = bytes.length - i;
  if (remaining === 1) {
    const chunk = bytes[i]! << 16;
    out += BASE64_ALPHABET[(chunk >>> 18) & 63]! + BASE64_ALPHABET[(chunk >>> 12) & 63]! + "==";
  } else if (remaining === 2) {
    const chunk = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out +=
      BASE64_ALPHABET[(chunk >>> 18) & 63]! +
      BASE64_ALPHABET[(chunk >>> 12) & 63]! +
      BASE64_ALPHABET[(chunk >>> 6) & 63]! +
      "=";
  }
  return out;
}

/**
 * Constant-time comparison for equal-length byte arrays using a full XOR accumulation loop.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Computes lowercase hex SHA-256 over exact UTF-8 or raw bytes using Web Crypto API.
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const digest = await getSubtleCrypto().digest("SHA-256", toBytes(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Computes Paymos canonical request body hash.
 * Returns `""` for an empty body (never `sha256("")`).
 * Rejects non-string, non-Uint8Array values with `TypeError`.
 */
export async function computeBodyHash(body?: string | Uint8Array): Promise<string> {
  if (body === undefined) return "";
  if (typeof body === "string") {
    return body.length === 0 ? "" : sha256Hex(body);
  }
  if (body instanceof Uint8Array) {
    return body.byteLength === 0 ? "" : sha256Hex(body);
  }
  throw new TypeError("Request body must be a string, Uint8Array, or undefined.");
}

async function hmacSha256Bytes(
  secret: string | Uint8Array,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const keyBytes = toBytes(secret);
  if (keyBytes.byteLength === 0) {
    throw new TypeError("HMAC secret must be non-empty.");
  }
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signatureBuffer = await subtle.sign("HMAC", key, data);
  return new Uint8Array(signatureBuffer);
}

function normalizeTimestamp(timestamp: string | number | undefined): string {
  const resolved = timestamp ?? Math.floor(Date.now() / 1000);
  if (typeof resolved === "number") {
    if (!Number.isSafeInteger(resolved) || resolved <= 0) {
      throw new TypeError("Request timestamp must be a positive integer Unix timestamp (1-12 digits).");
    }
    const str = String(resolved);
    if (!UNIX_TIMESTAMP_RE.test(str)) {
      throw new TypeError("Request timestamp must be a positive integer Unix timestamp (1-12 digits).");
    }
    return str;
  }
  if (typeof resolved !== "string" || !UNIX_TIMESTAMP_RE.test(resolved)) {
    throw new TypeError(
      "Request timestamp must be a positive integer Unix timestamp string without leading zeros (1-12 digits).",
    );
  }
  return resolved;
}

function normalizeQueryForSigning(query?: string | QueryParamsInput): string {
  if (query === undefined || query === "" || query === "?") return "";
  if (typeof query === "string") {
    if (
      !PRINTABLE_ASCII_QUERY_RE.test(query) ||
      query.includes("#") ||
      query.includes("\\")
    ) {
      throw new TypeError(
        "Request query string must contain only printable ASCII characters without whitespace, '#', or '\\'.",
      );
    }
    return query.startsWith("?") ? query : `?${query}`;
  }
  return canonicalizeQuery(query);
}

/**
 * Signs a Paymos Merchant API request using canonical HMAC-SHA256:
 * `Authorization: HMAC-SHA256 {api_key}:{base64(hmac_sha256(api_secret, "{ts}\n{METHOD}\n{path}\n{query}\n{body_hash}"))}`
 *
 * Server-side only — never invoke in browser bundles.
 */
export async function signPaymosRequest(
  input: SignPaymosRequestInput,
): Promise<SignedPaymosRequest> {
  if (
    typeof input.apiKey !== "string" ||
    input.apiKey.length === 0 ||
    INVALID_API_KEY_RE.test(input.apiKey)
  ) {
    throw new TypeError(
      "apiKey must be a non-empty string without whitespace, control characters, or ':'.",
    );
  }
  if (typeof input.apiSecret !== "string" || input.apiSecret.trim() === "") {
    throw new TypeError("apiSecret must be a non-empty string.");
  }
  if (
    typeof input.method !== "string" ||
    input.method.length === 0 ||
    CONTROL_CHARS_RE.test(input.method) ||
    !/^[A-Za-z]+$/.test(input.method)
  ) {
    throw new TypeError(
      "HTTP method must be a non-empty ASCII token without whitespace or control characters.",
    );
  }
  if (
    typeof input.path !== "string" ||
    !input.path.startsWith("/") ||
    CONTROL_CHARS_RE.test(input.path) ||
    /[?#\s]/.test(input.path)
  ) {
    throw new TypeError(
      "Request path must start with '/' and must not contain '?', '#', whitespace, or control characters.",
    );
  }

  const timestamp = normalizeTimestamp(input.timestamp);
  const upperMethod = input.method.toUpperCase();
  const query = normalizeQueryForSigning(input.query);
  const bodyHash = await computeBodyHash(input.body);
  const stringToSign = `${timestamp}\n${upperMethod}\n${input.path}\n${query}\n${bodyHash}`;
  const digest = await hmacSha256Bytes(input.apiSecret, toBytes(stringToSign));
  const signature = bytesToBase64(digest);
  const authorization = `HMAC-SHA256 ${input.apiKey}:${signature}`;

  return {
    timestamp,
    path: input.path,
    query,
    bodyHash,
    stringToSign,
    signature,
    authorization,
    headers: {
      Authorization: authorization,
      [PAYMOS_TIMESTAMP_HEADER]: timestamp,
    },
  };
}

/**
 * Parses a Paymos `X-Webhook-Signature` header (`t={unix},v1={64-lowercase-hex}[,v1=...]`).
 * Fails closed on oversized headers (>2048 chars), >16 `v1=` entries, whitespace around `=`,
 * duplicate/non-positive/leading-zero `t=`, non-64-lowercase-hex `v1=` entries, or missing `v1=`.
 */
export function parseWebhookSignatureHeader(
  header: string | null | undefined,
): ParsedWebhookHeader | null {
  if (typeof header !== "string" || header.length === 0 || header.length > MAX_WEBHOOK_HEADER_LENGTH) {
    return null;
  }
  if (header.trim() === "") {
    return null;
  }

  let timestamp: number | undefined;
  let timestampCount = 0;
  const signatures: string[] = [];

  for (const rawPart of header.split(",")) {
    const trimmedPart = rawPart.trim();
    if (trimmedPart === "") {
      return null;
    }
    const separator = trimmedPart.indexOf("=");
    if (separator < 1) {
      return null;
    }
    const key = trimmedPart.slice(0, separator);
    const value = trimmedPart.slice(separator + 1);
    if (key === "" || value === "" || /\s/.test(key) || /\s/.test(value)) {
      return null;
    }

    if (key === "t") {
      timestampCount += 1;
      if (timestampCount > 1 || !UNIX_TIMESTAMP_RE.test(value)) {
        return null;
      }
      timestamp = Number(value);
    } else if (key === "v1") {
      if (!LOWER_HEX_64_RE.test(value)) {
        return null;
      }
      signatures.push(value);
      if (signatures.length > MAX_WEBHOOK_SIGNATURES) {
        return null;
      }
    }
  }

  if (timestamp === undefined || timestampCount !== 1 || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

/**
 * Computes a lowercase hex HMAC-SHA256 webhook signature over `{timestamp}.{rawBody}`.
 */
export async function signWebhookPayload(
  secret: string,
  timestamp: number,
  rawBody: string | Uint8Array,
): Promise<string> {
  if (typeof secret !== "string" || secret.trim() === "") {
    throw new TypeError("Webhook secret must be a non-empty string.");
  }
  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    !UNIX_TIMESTAMP_RE.test(String(timestamp))
  ) {
    throw new TypeError("Webhook timestamp must be a positive integer Unix timestamp (1-12 digits).");
  }

  const payload = concatBytes(toBytes(`${timestamp}.`), toBytes(rawBody));
  const digest = await hmacSha256Bytes(secret, payload);
  return bytesToHex(digest);
}

/**
 * Constructs a valid `X-Webhook-Signature` header, optionally including a second `v1=` signature
 * to simulate dual-secret rotation.
 */
export async function buildWebhookSignatureHeader(
  input: BuildWebhookSignatureHeaderInput,
): Promise<string> {
  const primary = await signWebhookPayload(input.secret, input.timestamp, input.rawBody);
  const parts = [`t=${input.timestamp}`, `v1=${primary}`];
  if (input.secondarySecret !== undefined && input.secondarySecret.trim() !== "") {
    const secondary = await signWebhookPayload(input.secondarySecret, input.timestamp, input.rawBody);
    parts.push(`v1=${secondary}`);
  }
  return parts.join(",");
}

function collectCandidateSecrets(
  secret: string | readonly string[] | undefined | null,
  previousSecret?: string | undefined | null,
): string[] {
  const secrets: string[] = [];
  if (typeof secret === "string") {
    if (secret.trim() !== "") {
      secrets.push(secret);
    }
  } else if (Array.isArray(secret)) {
    for (const item of secret) {
      if (typeof item === "string" && item.trim() !== "") {
        secrets.push(item);
      }
    }
  }
  if (typeof previousSecret === "string" && previousSecret.trim() !== "") {
    secrets.push(previousSecret);
  }
  return secrets;
}

/**
 * Verifies a Paymos `X-Webhook-Signature` header (`t={unix},v1={64-lowercase-hex}`) fail-closed using Web Crypto API.
 * Supports dual-`v1=` headers, dual-secret rotation (`secret` array or `previousSecret`),
 * constant-time byte comparison, and a bounded replay window (`0..86400`, default `300s`).
 */
export async function verifyPaymosWebhook(
  input: VerifyPaymosWebhookInput,
): Promise<PaymosWebhookVerificationResult> {
  if (typeof input.rawBody !== "string" && !(input.rawBody instanceof Uint8Array)) {
    throw new TypeError("rawBody must be a string or Uint8Array.");
  }

  const candidateSecrets = collectCandidateSecrets(input.secret, input.previousSecret);
  if (candidateSecrets.length === 0) {
    return {
      valid: false,
      reason: "empty_secret",
      message: "Webhook signing secret is required.",
    };
  }

  const toleranceSeconds = input.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  if (
    !Number.isSafeInteger(toleranceSeconds) ||
    toleranceSeconds < MIN_WEBHOOK_TOLERANCE_SECONDS ||
    toleranceSeconds > MAX_WEBHOOK_TOLERANCE_SECONDS
  ) {
    return {
      valid: false,
      reason: "invalid_tolerance",
      message: `Replay tolerance must be an integer between ${MIN_WEBHOOK_TOLERANCE_SECONDS} and ${MAX_WEBHOOK_TOLERANCE_SECONDS} seconds.`,
    };
  }

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0) {
    return {
      valid: false,
      reason: "invalid_timestamp",
      message: "Reference Unix timestamp must be a non-negative integer.",
    };
  }

  const parsed = parseWebhookSignatureHeader(input.signatureHeader);
  if (!parsed) {
    return {
      valid: false,
      reason: "malformed_header",
      message: `Malformed ${PAYMOS_WEBHOOK_SIGNATURE_HEADER} header.`,
    };
  }

  const skewSeconds = Math.abs(nowSeconds - parsed.timestamp);
  if (skewSeconds > toleranceSeconds) {
    return {
      valid: false,
      reason: "timestamp_skew",
      message: `Webhook timestamp skew (${skewSeconds}s) exceeds the ${toleranceSeconds}s replay window.`,
      timestamp: parsed.timestamp,
      skewSeconds,
    };
  }

  const payload = concatBytes(toBytes(`${parsed.timestamp}.`), toBytes(input.rawBody));

  let matchedIndex = -1;
  let matchedSecretIndex = -1;
  let matchedSignature = "";

  for (let secretIndex = 0; secretIndex < candidateSecrets.length; secretIndex += 1) {
    const expectedBytes = await hmacSha256Bytes(candidateSecrets[secretIndex]!, payload);
    for (let sigIndex = 0; sigIndex < parsed.signatures.length; sigIndex += 1) {
      const candidateHex = parsed.signatures[sigIndex]!;
      const candidateBytes = hexToBytes(candidateHex);
      if (candidateBytes !== null && constantTimeEqual(candidateBytes, expectedBytes)) {
        if (matchedIndex === -1) {
          matchedIndex = sigIndex;
          matchedSecretIndex = secretIndex;
          matchedSignature = candidateHex;
        }
      }
    }
  }

  if (matchedIndex !== -1) {
    return {
      valid: true,
      timestamp: parsed.timestamp,
      matchedSignature,
      matchedIndex,
      matchedSecretIndex,
      signatureCount: parsed.signatures.length,
      skewSeconds,
    };
  }

  return {
    valid: false,
    reason: "signature_mismatch",
    message: "Webhook signature did not match payload bytes.",
    timestamp: parsed.timestamp,
    skewSeconds,
  };
}

import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  MAX_WEBHOOK_TOLERANCE_SECONDS,
  MIN_WEBHOOK_TOLERANCE_SECONDS,
  PAYMOS_API_ORIGIN,
  PAYMOS_TIMESTAMP_HEADER,
  PAYMOS_USER_AGENT,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
} from "./constants.js";
import {
  buildWebhookSignatureHeader,
  computeBodyHash,
  constantTimeEqual,
  parseWebhookSignatureHeader,
  sha256Hex,
  signPaymosRequest,
  signWebhookPayload,
  verifyPaymosWebhook,
  type BuildWebhookSignatureHeaderInput,
  type ParsedWebhookHeader,
  type PaymosWebhookVerificationResult,
  type SignPaymosRequestInput,
  type SignedPaymosRequest,
  type VerifyPaymosWebhookInput,
  type WebhookVerificationFailureReason,
} from "./crypto.js";
import { PaymosConfigurationError, PaymosError } from "./errors.js";
import {
  canonicalizeQuery,
  encodePathSegment,
  rfc3986Encode,
  type QueryParamsInput,
  type QueryParamValue,
} from "./query.js";

export {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  MAX_WEBHOOK_TOLERANCE_SECONDS,
  MIN_WEBHOOK_TOLERANCE_SECONDS,
  PAYMOS_API_ORIGIN,
  PAYMOS_TIMESTAMP_HEADER,
  PAYMOS_USER_AGENT,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
  PaymosConfigurationError,
  PaymosError,
  buildWebhookSignatureHeader,
  canonicalizeQuery,
  computeBodyHash,
  constantTimeEqual,
  encodePathSegment,
  parseWebhookSignatureHeader,
  rfc3986Encode,
  sha256Hex,
  signPaymosRequest,
  signWebhookPayload,
  verifyPaymosWebhook,
  type BuildWebhookSignatureHeaderInput,
  type ParsedWebhookHeader,
  type PaymosWebhookVerificationResult,
  type QueryParamValue,
  type QueryParamsInput,
  type SignPaymosRequestInput,
  type SignedPaymosRequest,
  type VerifyPaymosWebhookInput,
  type WebhookVerificationFailureReason,
};

export interface CreatePaymosAuthHeadersInput extends SignPaymosRequestInput {
  readonly userAgent?: string;
}

export interface CreateSignedProxyHeadersInput {
  /** Payment (`pk_*`) or Payout (`rk_*`) API key. */
  readonly apiKey: string;
  /** Corresponding API secret (`sk_*`). */
  readonly apiSecret: string;
  /**
   * Optional dedicated Payout key (`rk_*`) used automatically when proxying
   * `/v1/balances` (and `/v1/withdrawals*` if `allowWithdrawals: true` is explicitly opted in).
   */
  readonly payoutApiKey?: string;
  /** Corresponding Payout API secret when `payoutApiKey` is configured. */
  readonly payoutApiSecret?: string;
  readonly method: string;
  /** Upstream Paymos API path (strictly matching `/^\/v1(?:\/[A-Za-z0-9._~-]+)+$/`). */
  readonly path: string;
  readonly query?: string | QueryParamsInput;
  readonly body?: string | Uint8Array;
  readonly timestamp?: string | number;
  readonly userAgent?: string;
  /**
   * Explicitly allowed HTTP methods. Defaults to `["GET"]`.
   * Non-`GET` methods also require `allowUnsafeMethods: true`.
   */
  readonly allowedMethods?: readonly string[];
  /**
   * Must be `true` to permit signing non-`GET` methods (e.g. `POST`).
   * Defaults to `false` (strict read-only Backstage proxy posture).
   */
  readonly allowUnsafeMethods?: boolean;
  /**
   * Must be `true` to permit signing `/v1/withdrawals*` or `/v1/sandbox/withdrawals*`.
   * Defaults to `false` so Backstage read-only dashboards cannot initiate payouts.
   */
  readonly allowWithdrawals?: boolean;
}

export interface SignedProxyHeadersResult extends SignedPaymosRequest {
  readonly keyScope: "payment" | "payout";
  readonly proxyHeaders: Record<string, string>;
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_OR_CONTROL_RE = /[\s\u0000-\u001f\u007f]/;
const STRICT_V1_PATH_RE = /^\/v1(?:\/[A-Za-z0-9._~-]+)+$/;

function hasBodyContent(body?: string | Uint8Array): boolean {
  if (body === undefined) return false;
  return typeof body === "string" ? body.length > 0 : body.byteLength > 0;
}

function resolveUserAgent(userAgent: string | undefined): string {
  if (userAgent === undefined) {
    return PAYMOS_USER_AGENT;
  }
  if (typeof userAgent !== "string" || CONTROL_CHARS_RE.test(userAgent)) {
    throw new PaymosConfigurationError("userAgent must not contain control characters.");
  }
  const trimmed = userAgent.trim();
  return trimmed === "" ? PAYMOS_USER_AGENT : trimmed;
}

function assertValidPaymosV1Path(path: string): void {
  if (typeof path !== "string" || path.includes("//") || !STRICT_V1_PATH_RE.test(path)) {
    throw new PaymosConfigurationError(
      "Proxied Paymos API path must strictly match /v1/<segment> using unencoded ASCII URL-safe segments without '//' or '%'.",
    );
  }
  const segments = path.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new PaymosConfigurationError("Proxied Paymos API path must not contain traversal segments.");
  }
}

function isWithdrawalPath(path: string): boolean {
  const normalized = path.toLowerCase();
  return (
    normalized === "/v1/withdrawals" ||
    normalized.startsWith("/v1/withdrawals/") ||
    normalized === "/v1/sandbox/withdrawals" ||
    normalized.startsWith("/v1/sandbox/withdrawals/")
  );
}

function isPayoutScopedPath(path: string): boolean {
  const normalized = path.toLowerCase();
  return (
    normalized === "/v1/balances" ||
    normalized.startsWith("/v1/balances/") ||
    isWithdrawalPath(normalized)
  );
}

/**
 * Generates canonical Paymos authentication headers (`Authorization` + `X-Request-Timestamp` +
 * `Accept` + `User-Agent`, plus `Content-Type: application/json` when a body is present).
 */
export async function createPaymosAuthHeaders(
  input: CreatePaymosAuthHeadersInput,
): Promise<Record<string, string>> {
  const userAgent = resolveUserAgent(input.userAgent);
  const signed = await signPaymosRequest(input);
  const headers: Record<string, string> = {
    Authorization: signed.authorization,
    [PAYMOS_TIMESTAMP_HEADER]: signed.timestamp,
    Accept: "application/json",
    "User-Agent": userAgent,
  };
  if (hasBodyContent(input.body)) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

/**
 * Backstage backend proxy helper that enforces a strict read-only default (`GET`-only,
 * withdrawals blocked), validates an upstream `/v1/*` path, optionally routes `/v1/balances`
 * to a dedicated Payout (`rk_*`) key, and returns fresh HMAC-SHA256 signed headers.
 *
 * Server-side only — never bundle API secrets in Backstage frontend code.
 */
export async function createSignedProxyHeaders(
  input: CreateSignedProxyHeadersInput,
): Promise<SignedProxyHeadersResult> {
  assertValidPaymosV1Path(input.path);
  const userAgent = resolveUserAgent(input.userAgent);

  if (typeof input.method !== "string" || !/^[A-Za-z]+$/.test(input.method)) {
    throw new TypeError(
      "HTTP method must be a non-empty ASCII token without whitespace or control characters.",
    );
  }
  const upperMethod = input.method.toUpperCase();

  if (input.allowedMethods !== undefined) {
    const normalizedAllowed = input.allowedMethods.map((m) => m.toUpperCase());
    if (!normalizedAllowed.includes(upperMethod)) {
      throw new PaymosConfigurationError(
        `HTTP method ${upperMethod} is not permitted by allowedMethods.`,
      );
    }
  }
  if (upperMethod !== "GET" && input.allowUnsafeMethods !== true) {
    throw new PaymosConfigurationError(
      `HTTP method ${upperMethod} is blocked by default in Backstage proxy signing. Pass allowUnsafeMethods: true to opt in explicitly.`,
    );
  }

  if (isWithdrawalPath(input.path) && input.allowWithdrawals !== true) {
    throw new PaymosConfigurationError(
      "Withdrawal endpoints are blocked by default in Backstage proxy signing. Pass allowWithdrawals: true to opt in explicitly.",
    );
  }

  const hasDedicatedPayoutKey =
    typeof input.payoutApiKey === "string" &&
    input.payoutApiKey.trim() !== "" &&
    typeof input.payoutApiSecret === "string" &&
    input.payoutApiSecret.trim() !== "";

  if (input.payoutApiKey !== undefined || input.payoutApiSecret !== undefined) {
    if (!hasDedicatedPayoutKey) {
      throw new PaymosConfigurationError(
        "Both payoutApiKey and payoutApiSecret must be non-empty when configuring dedicated payout credentials.",
      );
    }
    if (!input.payoutApiKey!.startsWith("rk_")) {
      throw new PaymosConfigurationError(
        "payoutApiKey must be a Paymos Payout key starting with 'rk_'.",
      );
    }
  }

  const wantsPayout = isPayoutScopedPath(input.path);
  const usePayout = wantsPayout && hasDedicatedPayoutKey;
  const activeKey = usePayout ? input.payoutApiKey! : input.apiKey;
  const activeSecret = usePayout ? input.payoutApiSecret! : input.apiSecret;

  const signed = await signPaymosRequest({
    apiKey: activeKey,
    apiSecret: activeSecret,
    timestamp: input.timestamp,
    method: upperMethod,
    path: input.path,
    query: input.query,
    body: input.body,
  });

  const proxyHeaders: Record<string, string> = {
    Authorization: signed.authorization,
    [PAYMOS_TIMESTAMP_HEADER]: signed.timestamp,
    Accept: "application/json",
    "User-Agent": userAgent,
  };
  if (hasBodyContent(input.body)) {
    proxyHeaders["Content-Type"] = "application/json";
  }

  return {
    ...signed,
    keyScope: activeKey.startsWith("rk_") ? "payout" : "payment",
    proxyHeaders,
  };
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isReservedOrPrivateIpv4(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function parseIpv6(rawHost: string): number[] | null {
  if (!rawHost.startsWith("[") || !rawHost.endsWith("]")) return null;
  let addr = rawHost.slice(1, -1).toLowerCase();
  if (addr === "" || addr.includes("%")) return null;

  let embeddedIpv4Groups: number[] = [];
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes(".")) {
    const ipv4 = parseIpv4(addr.slice(lastColon + 1));
    if (!ipv4) return null;
    embeddedIpv4Groups = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]];
    addr = addr.slice(0, lastColon);
  }

  const halves = addr.split("::");
  if (halves.length > 2) return null;

  const parseSide = (segment: string): number[] | null => {
    if (segment === "") return [];
    const groups: number[] = [];
    for (const part of segment.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(Number.parseInt(part, 16));
    }
    return groups;
  };

  const left = parseSide(halves[0]!);
  if (!left) return null;

  if (halves.length === 1) {
    const combined = [...left, ...embeddedIpv4Groups];
    return combined.length === 8 ? combined : null;
  }

  const right = parseSide(halves[1]!);
  if (!right) return null;
  const totalSpecified = left.length + right.length + embeddedIpv4Groups.length;
  if (totalSpecified >= 8) return null;
  const zeros = new Array<number>(8 - totalSpecified).fill(0);
  return [...left, ...zeros, ...right, ...embeddedIpv4Groups];
}

function isGlobalUnicastIpv6(groups: number[]): boolean {
  const g0 = groups[0]!;
  const g1 = groups[1]!;
  const g2 = groups[2]!;
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && g1 === 0x0000) return false;
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0x0000) return false;
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0010) return false;
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0020) return false;
  if (g0 === 0x2001 && g1 === 0x0db8) return false;
  if (g0 === 0x2002) return false;
  if (g0 === 0x3fff && (g1 & 0xf000) === 0x0000) return false;
  return true;
}

/**
 * Strict anti-SSRF validator for server-side upstream Paymos API origin URLs.
 * Defaults to `https://api.paymos.io`; permits only omitted port, `443`, or `1024..65535`;
 * rejects `http://`, privileged non-443 ports `1..1023`, userinfo, query/fragment,
 * non-root paths, localhost/internal names, and private/loopback/link-local/reserved IPs.
 */
export function isValidPaymosUpstreamUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return false;
  if (WHITESPACE_OR_CONTROL_RE.test(rawUrl)) return false;

  const rawMatch = /^https:\/\/(\[[^\]]+\]|[^/?#:@\\[\]]+)(?::(\d{1,5}))?\/?$/i.exec(rawUrl);
  if (!rawMatch) return false;
  const rawHost = rawMatch[1]!.toLowerCase();
  const rawPort = rawMatch[2];
  if (rawHost.includes("%")) return false;
  if (rawPort !== undefined) {
    if (rawPort.startsWith("0")) return false;
    const portNum = Number(rawPort);
    if (portNum !== 443 && (portNum < 1024 || portNum > 65535)) return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.search !== "" || parsed.hash !== "") return false;
  if (parsed.pathname !== "/") return false;

  const host = parsed.hostname.toLowerCase();
  if (host === "") return false;

  if (host.startsWith("[") || host.includes(":")) {
    if (!rawHost.startsWith("[") || !rawHost.endsWith("]")) return false;
    const groups = parseIpv6(host);
    return groups !== null && isGlobalUnicastIpv6(groups);
  }

  const ipv4 = parseIpv4(host);
  if (ipv4 !== null) {
    if (rawHost !== host) return false;
    return !isReservedOrPrivateIpv4(ipv4);
  }

  if (rawHost.endsWith(".") || host.endsWith(".") || host.startsWith(".") || host.includes("..")) {
    return false;
  }

  if (
    host === "localhost" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return false;
  }

  if (!host.includes(".")) return false;

  const labels = host.split(".");
  if (labels.some((label) => label.length === 0) || /^\d+$/.test(labels[labels.length - 1]!)) {
    return false;
  }

  return true;
}

export function normalizePaymosUpstreamUrl(rawUrl: string = PAYMOS_API_ORIGIN): string {
  if (!isValidPaymosUpstreamUrl(rawUrl)) {
    throw new PaymosConfigurationError(
      `upstreamBaseUrl must be a valid public HTTPS root URL on port 443 or 1024-65535 (defaults to ${PAYMOS_API_ORIGIN}).`,
    );
  }
  return new URL(rawUrl).origin;
}

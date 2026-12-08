import { isValidPaymosProjectId } from "./annotations.js";
import {
  PAYMOS_ALLOWED_EXTERNAL_ORIGINS,
  PAYMOS_DASHBOARD_ORIGIN,
} from "./constants.js";
import { PaymosConfigurationError } from "./errors.js";
import type { PaymosEnvironment } from "./types.js";

const WHITESPACE_OR_CONTROL_RE = /[\s\u0000-\u001f\u007f]/;
const ENCODED_TRAVERSAL_RE = /%(?:25)*(?:2e|2f|5c)/i;
const SAFE_RESOURCE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function hasUnsafePathSegments(pathname: string): boolean {
  if (
    pathname.includes("\\") ||
    pathname.includes("//") ||
    ENCODED_TRAVERSAL_RE.test(pathname)
  ) {
    return true;
  }
  const segments = pathname.split("/");
  return segments.some((segment) => segment === "." || segment === "..");
}

function hasAtSignInHttpsAuthority(rawHttpsUrl: string): boolean {
  const afterScheme = rawHttpsUrl.slice(8);
  const stopIdx = afterScheme.search(/[/?#]/);
  const authority = stopIdx === -1 ? afterScheme : afterScheme.slice(0, stopIdx);
  return authority.includes("@");
}

/**
 * Validates a Backstage frontend proxy base URL or relative path.
 * Accepts ONLY:
 * - A concrete same-origin relative path starting with `/` (never `/`, never `//`, never `..`, `?`, `#`, `\`, or control chars)
 * - An `https://` URL without credentials (`@` rejected anywhere in authority), query string, fragment, or path traversal
 * Rejects `javascript:`, `data:`, `vbscript:`, cleartext `http://`, and protocol-relative URLs.
 */
export function isValidProxyBaseUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return false;
  }
  if (WHITESPACE_OR_CONTROL_RE.test(rawUrl)) {
    return false;
  }
  if (rawUrl.includes("?") || rawUrl.includes("#") || rawUrl.includes("\\")) {
    return false;
  }

  if (rawUrl.startsWith("/")) {
    if (rawUrl.startsWith("//") || /^\/+$/.test(rawUrl)) {
      return false;
    }
    return !hasUnsafePathSegments(rawUrl);
  }

  if (!/^https:\/\//i.test(rawUrl)) {
    return false;
  }
  if (hasAtSignInHttpsAuthority(rawUrl)) {
    return false;
  }

  const pathStart = rawUrl.indexOf("/", 8);
  const rawPath = pathStart === -1 ? "/" : rawUrl.slice(pathStart);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.search !== "" || parsed.hash !== "") return false;
  if (parsed.hostname === "") return false;
  if (hasUnsafePathSegments(rawPath) || hasUnsafePathSegments(parsed.pathname)) {
    return false;
  }

  return true;
}

/**
 * Validates and normalizes a Backstage proxy base URL or relative path by stripping trailing slashes.
 */
export function normalizeProxyBaseUrl(rawUrl: string): string {
  if (!isValidProxyBaseUrl(rawUrl)) {
    throw new PaymosConfigurationError(
      "proxyBaseUrl must be a safe concrete relative path (e.g. /api/paymos or /api/proxy/paymos) or an HTTPS URL without credentials, query, or traversal segments.",
    );
  }
  if (rawUrl.startsWith("/")) {
    return rawUrl.replace(/\/+$/, "");
  }
  const parsed = new URL(rawUrl);
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Validates a relative proxy subpath (such as `/paymos`) appended to Backstage's `discoveryApi.getBaseUrl("proxy")`.
 */
export function normalizeProxySubpath(subpath: string): string {
  if (typeof subpath !== "string" || !subpath.startsWith("/") || !isValidProxyBaseUrl(subpath)) {
    throw new PaymosConfigurationError(
      "proxyPath must be a safe relative path starting with '/' (e.g. /paymos).",
    );
  }
  return subpath.replace(/\/+$/, "");
}

/**
 * Validates a Paymos resource identifier (e.g. `inv_*`, `prj_*`, `pch_*`) before embedding
 * it in a single URL path segment. Rejects slashes, dots, whitespace, and control characters.
 */
export function assertSafePathResourceId(value: unknown, label: string): string {
  if (typeof value !== "string" || !SAFE_RESOURCE_ID_RE.test(value)) {
    throw new TypeError(
      `${label} must be a non-empty alphanumeric/hyphen/underscore identifier without path or query characters.`,
    );
  }
  return value;
}

/**
 * Checks whether an external URL is strictly pinned to an official Paymos interactive origin
 * (`https://app.paymos.io` or `https://checkout.paymos.io`) over HTTPS with no embedded credentials.
 */
export function isSafePaymosExternalUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return false;
  }
  if (WHITESPACE_OR_CONTROL_RE.test(rawUrl) || rawUrl.includes("\\")) {
    return false;
  }
  if (!/^https:\/\//i.test(rawUrl)) {
    return false;
  }
  if (hasAtSignInHttpsAuthority(rawUrl)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.port !== "") return false;
  return (PAYMOS_ALLOWED_EXTERNAL_ORIGINS as readonly string[]).includes(parsed.origin);
}

/**
 * Returns the canonicalized URL (`parsed.href`) if strictly pinned to `https://app.paymos.io` or
 * `https://checkout.paymos.io`, or `null` otherwise.
 */
export function resolveSafePaymosExternalUrl(rawUrl: unknown): string | null {
  if (!isSafePaymosExternalUrl(rawUrl)) {
    return null;
  }
  return new URL(rawUrl).href;
}

/**
 * Builds a strictly pinned Paymos Merchant Dashboard project URL on `https://app.paymos.io`.
 */
export function buildPaymosDashboardProjectUrl(
  projectId: string,
  _environment?: PaymosEnvironment,
): string {
  if (!isValidPaymosProjectId(projectId)) {
    throw new TypeError("projectId must match Paymos project ID format prj_*.");
  }
  return `${PAYMOS_DASHBOARD_ORIGIN}/projects/${encodeURIComponent(projectId)}`;
}

/**
 * Builds a strictly pinned Paymos Merchant Dashboard invoice URL on `https://app.paymos.io`.
 */
export function buildPaymosDashboardInvoiceUrl(invoiceId: string): string | null {
  if (typeof invoiceId !== "string" || !SAFE_RESOURCE_ID_RE.test(invoiceId)) {
    return null;
  }
  return `${PAYMOS_DASHBOARD_ORIGIN}/invoices/${encodeURIComponent(invoiceId)}`;
}

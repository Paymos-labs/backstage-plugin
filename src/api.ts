import {
  PAYMOS_DEFAULT_BACKEND_PLUGIN_ID,
  PAYMOS_DEFAULT_PROXY_PATH,
} from "./constants.js";
import {
  PaymosApiError,
  PaymosConfigurationError,
  PaymosResponseError,
  sanitizeErrorText,
} from "./errors.js";
import { canonicalizeQuery, encodePathSegment, type QueryParamsInput } from "./query.js";
import type {
  ListInvoicesParams,
  ListPaymentChannelsParams,
  PaymosApi,
  PaymosBalance,
  PaymosDiscoveryApi,
  PaymosFetchApi,
  PaymosInvoice,
  PaymosInvoiceListItem,
  PaymosInvoiceListPage,
  PaymosPaymentChannel,
  PaymosPaymentChannelListPage,
  PaymosProblemDetails,
  PaymosRequestOptions,
} from "./types.js";
import {
  assertSafePathResourceId,
  normalizeProxyBaseUrl,
  normalizeProxySubpath,
} from "./urls.js";

export interface PaymosApiClientOptions {
  /** Backstage `fetchApi` (or `{ fetch }` wrapper). Defaults to `globalThis.fetch`. */
  readonly fetchApi?: PaymosFetchApi;
  /** Optional Backstage `discoveryApi` used to resolve the Paymos backend plugin (or proxy) base URL. */
  readonly discoveryApi?: PaymosDiscoveryApi;
  /**
   * Backstage backend plugin ID passed to `discoveryApi.getBaseUrl(...)`.
   * Defaults to `"paymos"` when `proxyPath` is omitted (matching a Backstage New Backend System
   * plugin mounted at `/api/paymos`), or `"proxy"` when `proxyPath` is supplied (e.g. `proxyPath: "/paymos"`).
   */
  readonly discoveryPluginId?: string;
  /**
   * Optional relative subpath appended to `discoveryApi.getBaseUrl(discoveryPluginId)` (e.g. `"/paymos"`
   * when routing through `discoveryPluginId: "proxy"`), or full relative path when `discoveryApi` is
   * omitted (defaults to `"/api/proxy/paymos"`).
   */
  readonly proxyPath?: string;
  /**
   * Explicit backend/proxy base URL or relative path (e.g. `"/api/paymos"`, `"/api/proxy/paymos"`,
   * or `"https://backstage.example.com/api/paymos"`). Takes precedence over `discoveryApi`.
   */
  readonly proxyBaseUrl?: string;
  /**
   * Optional dedicated Backstage proxy base URL/path for `GET /v1/balances` when Payout (`rk_*`)
   * credentials are isolated on a separate route (e.g. `"/api/paymos-payout"`).
   */
  readonly payoutProxyBaseUrl?: string;
  /** Default per-request timeout in milliseconds (defaults to `15000`). */
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DISCOVERY_PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
}

function parseProblemDetails(rawBody: string): PaymosProblemDetails | null {
  if (rawBody.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!isPlainObject(parsed)) return null;
    return parsed as PaymosProblemDetails;
  } catch {
    return null;
  }
}

function buildSanitizedApiError(status: number, rawBody: string, headers: Headers): PaymosApiError {
  const problem = parseProblemDetails(rawBody);
  const retryAfterSeconds = parseRetryAfterSeconds(headers.get("retry-after"));

  if (problem) {
    const base =
      typeof problem.detail === "string" && problem.detail.trim() !== ""
        ? problem.detail
        : typeof problem.title === "string" && problem.title.trim() !== ""
          ? problem.title
          : `Paymos proxy request failed (HTTP ${status})`;
    return new PaymosApiError({
      status,
      message: sanitizeErrorText(base),
      problem,
      retryAfterSeconds,
    });
  }

  return new PaymosApiError({
    status,
    message: `Paymos proxy request failed (HTTP ${status}).`,
    problem: null,
    retryAfterSeconds,
  });
}

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") {
    return reason;
  }
  const error = new Error("The Paymos request was aborted.");
  error.name = "AbortError";
  return error;
}

function validatePositiveSafeInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new PaymosConfigurationError(`${name} must be a positive safe integer.`);
  }
}

function validateNonNegativeSafeInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PaymosConfigurationError(`${name} must be a non-negative safe integer.`);
  }
}

function validateBalancesPayload(payload: unknown): PaymosBalance[] {
  if (!Array.isArray(payload)) {
    throw new PaymosResponseError("Expected /v1/balances to return a JSON array.");
  }
  const result: PaymosBalance[] = [];
  for (const item of payload) {
    if (
      !isPlainObject(item) ||
      typeof item.currency !== "string" ||
      item.currency.trim() === "" ||
      typeof item.available !== "string"
    ) {
      throw new PaymosResponseError(
        "Malformed balance entry in /v1/balances response (expected currency and available strings).",
      );
    }
    result.push({
      currency: item.currency,
      available: item.available,
    });
  }
  return result;
}

function validateInvoiceListItem(item: unknown): PaymosInvoiceListItem {
  if (
    !isPlainObject(item) ||
    typeof item.invoice_id !== "string" ||
    typeof item.project_id !== "string" ||
    typeof item.external_order_id !== "string" ||
    typeof item.status !== "string" ||
    typeof item.is_final !== "boolean" ||
    typeof item.is_test !== "boolean" ||
    typeof item.amount !== "string" ||
    typeof item.currency !== "string" ||
    typeof item.created_at !== "number" ||
    !Number.isFinite(item.created_at) ||
    (item.network !== undefined && item.network !== null && typeof item.network !== "string") ||
    (item.client_id !== undefined && item.client_id !== null && typeof item.client_id !== "string") ||
    (item.payment_url !== undefined &&
      item.payment_url !== null &&
      typeof item.payment_url !== "string")
  ) {
    throw new PaymosResponseError("Malformed invoice item in /v1/invoices response.");
  }
  return item as unknown as PaymosInvoiceListItem;
}

function validateInvoiceListPage(payload: unknown): PaymosInvoiceListPage {
  if (!isPlainObject(payload) || !Array.isArray(payload.items)) {
    throw new PaymosResponseError("Expected /v1/invoices to return an object with an items array.");
  }
  const nextCursor = payload.next_cursor;
  if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== "string") {
    throw new PaymosResponseError("Expected next_cursor in /v1/invoices to be a string or null.");
  }
  return {
    items: payload.items.map(validateInvoiceListItem),
    next_cursor: nextCursor ?? null,
  };
}

function validateInvoice(payload: unknown): PaymosInvoice {
  if (
    !isPlainObject(payload) ||
    typeof payload.invoice_id !== "string" ||
    typeof payload.project_id !== "string" ||
    typeof payload.status !== "string" ||
    typeof payload.is_final !== "boolean" ||
    typeof payload.is_test !== "boolean" ||
    typeof payload.created_at !== "number" ||
    !Number.isFinite(payload.created_at) ||
    typeof payload.updated_at !== "number" ||
    !Number.isFinite(payload.updated_at) ||
    !isPlainObject(payload.order) ||
    typeof payload.order.external_id !== "string" ||
    typeof payload.order.amount !== "string" ||
    typeof payload.order.currency !== "string"
  ) {
    throw new PaymosResponseError("Malformed invoice payload from /v1/invoices/{id}.");
  }
  return payload as unknown as PaymosInvoice;
}

function validatePaymentChannelListPage(payload: unknown): PaymosPaymentChannelListPage {
  if (!isPlainObject(payload) || !Array.isArray(payload.items)) {
    throw new PaymosResponseError(
      "Expected /v1/payment-channels to return an object with an items array.",
    );
  }
  const nextCursor = payload.next_cursor;
  if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== "string") {
    throw new PaymosResponseError(
      "Expected next_cursor in /v1/payment-channels to be a string or null.",
    );
  }
  const items: PaymosPaymentChannel[] = [];
  for (const item of payload.items) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== "string" ||
      typeof item.project_id !== "string" ||
      typeof item.external_id !== "string" ||
      typeof item.status !== "string" ||
      !Array.isArray(item.networks)
    ) {
      throw new PaymosResponseError(
        "Malformed payment channel entry in /v1/payment-channels response.",
      );
    }
    items.push(item as unknown as PaymosPaymentChannel);
  }
  return {
    items,
    next_cursor: nextCursor ?? null,
  };
}

/**
 * Frontend-safe Backstage API client for Paymos.
 *
 * All requests route exclusively through a configured Backstage backend plugin
 * (`discoveryApi.getBaseUrl("paymos")` by default) or Backstage backend proxy path
 * (e.g. `"/api/proxy/paymos"`). This client NEVER holds, accepts, or embeds `apiSecret`
 * or `webhookSecret` in browser bundles; request signing occurs strictly server-side
 * using `@paymos/backstage-plugin/server`.
 */
export class PaymosApiClient implements PaymosApi {
  private readonly fetchApi: PaymosFetchApi;
  private readonly discoveryApi: PaymosDiscoveryApi | undefined;
  private readonly discoveryPluginId: string;
  private readonly explicitProxyBaseUrl: string | undefined;
  private readonly discoverySubpath: string;
  private readonly payoutProxyBaseUrl: string | undefined;
  private readonly defaultTimeoutMs: number;

  constructor(options: PaymosApiClientOptions = {}) {
    const fetchApi =
      options.fetchApi ??
      (typeof globalThis.fetch === "function"
        ? { fetch: globalThis.fetch.bind(globalThis) }
        : undefined);
    if (!fetchApi || typeof fetchApi.fetch !== "function") {
      throw new PaymosConfigurationError(
        "A Backstage FetchApi or global fetch implementation is required.",
      );
    }
    this.fetchApi = fetchApi;
    this.discoveryApi = options.discoveryApi;

    if (options.discoveryPluginId !== undefined) {
      if (
        typeof options.discoveryPluginId !== "string" ||
        !DISCOVERY_PLUGIN_ID_RE.test(options.discoveryPluginId)
      ) {
        throw new PaymosConfigurationError(
          "discoveryPluginId must be a valid Backstage plugin identifier (alphanumeric, '-', '_').",
        );
      }
    }

    if (options.proxyBaseUrl !== undefined) {
      this.explicitProxyBaseUrl = normalizeProxyBaseUrl(options.proxyBaseUrl);
      this.discoveryPluginId = options.discoveryPluginId ?? PAYMOS_DEFAULT_BACKEND_PLUGIN_ID;
      this.discoverySubpath = "";
    } else if (options.discoveryApi) {
      this.explicitProxyBaseUrl = undefined;
      if (options.discoveryPluginId !== undefined) {
        this.discoveryPluginId = options.discoveryPluginId;
        this.discoverySubpath =
          options.proxyPath !== undefined ? normalizeProxySubpath(options.proxyPath) : "";
      } else if (options.proxyPath !== undefined) {
        this.discoveryPluginId = "proxy";
        this.discoverySubpath = normalizeProxySubpath(options.proxyPath);
      } else {
        this.discoveryPluginId = PAYMOS_DEFAULT_BACKEND_PLUGIN_ID;
        this.discoverySubpath = "";
      }
    } else {
      this.explicitProxyBaseUrl = normalizeProxyBaseUrl(
        options.proxyPath ?? PAYMOS_DEFAULT_PROXY_PATH,
      );
      this.discoveryPluginId = options.discoveryPluginId ?? PAYMOS_DEFAULT_BACKEND_PLUGIN_ID;
      this.discoverySubpath = "";
    }

    if (options.payoutProxyBaseUrl !== undefined) {
      this.payoutProxyBaseUrl = normalizeProxyBaseUrl(options.payoutProxyBaseUrl);
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    validatePositiveSafeInt(timeoutMs, "timeoutMs");
    this.defaultTimeoutMs = timeoutMs;
  }

  private async resolveBaseUrl(usePayoutProxy = false): Promise<string> {
    if (usePayoutProxy && this.payoutProxyBaseUrl !== undefined) {
      return this.payoutProxyBaseUrl;
    }
    if (this.explicitProxyBaseUrl !== undefined) {
      return this.explicitProxyBaseUrl;
    }
    const discovered = await this.discoveryApi!.getBaseUrl(this.discoveryPluginId);
    const normalizedRoot = normalizeProxyBaseUrl(discovered);
    return `${normalizedRoot}${this.discoverySubpath}`;
  }

  private async getJson(
    path: string,
    query?: QueryParamsInput,
    options?: PaymosRequestOptions,
    usePayoutProxy = false,
  ): Promise<unknown> {
    const externalSignal = options?.signal;
    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal);
    }

    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    validatePositiveSafeInt(timeoutMs, "timeoutMs");

    const baseUrl = await this.resolveBaseUrl(usePayoutProxy);
    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal);
    }

    const queryString = query ? canonicalizeQuery(query) : "";
    const url = `${baseUrl}${path}${queryString}`;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort(externalSignal?.reason);
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const response = await this.fetchApi.fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      const rawBody = await response.text();
      if (!response.ok) {
        throw buildSanitizedApiError(response.status, rawBody, response.headers);
      }

      if (rawBody.trim() === "") {
        throw new PaymosResponseError(`Empty JSON body returned for ${path}.`);
      }

      try {
        return JSON.parse(rawBody) as unknown;
      } catch {
        throw new PaymosResponseError(`Invalid JSON body returned for ${path}.`);
      }
    } catch (error) {
      if (externalSignal?.aborted) {
        throw createAbortError(externalSignal);
      }
      if (timedOut) {
        throw new PaymosApiError({
          status: 408,
          message: `Paymos proxy request timed out after ${timeoutMs}ms.`,
        });
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      if (error instanceof PaymosApiError || error instanceof PaymosResponseError) {
        throw error;
      }
      throw new PaymosApiError({
        status: 0,
        message: error instanceof Error ? error.message : "Network error contacting Paymos proxy.",
      });
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  /**
   * Retrieves unified merchant asset balances (`GET /v1/balances`).
   * Note: requires a Payout (`rk_*`) key on the Backstage backend plugin/proxy.
   */
  async getBalances(options?: PaymosRequestOptions): Promise<PaymosBalance[]> {
    const data = await this.getJson("/v1/balances", undefined, options, true);
    return validateBalancesPayload(data);
  }

  /**
   * Lists merchant invoices (`GET /v1/invoices`), optionally scoped by `project_id`.
   */
  async listInvoices(
    params: ListInvoicesParams = {},
    options?: PaymosRequestOptions,
  ): Promise<PaymosInvoiceListPage> {
    if (params.limit !== undefined) {
      validatePositiveSafeInt(params.limit, "limit");
    }
    if (params.created_from !== undefined) {
      validateNonNegativeSafeInt(params.created_from, "created_from");
    }
    if (params.created_to !== undefined) {
      validateNonNegativeSafeInt(params.created_to, "created_to");
    }
    const query: Record<string, string | number | readonly string[] | undefined> = {
      project_id: params.project_id,
      limit: params.limit,
      cursor: params.cursor,
      status: params.status ? [...params.status] : undefined,
      external_order_id: params.external_order_id,
      created_from: params.created_from,
      created_to: params.created_to,
    };
    const data = await this.getJson("/v1/invoices", query, options, false);
    return validateInvoiceListPage(data);
  }

  /**
   * Retrieves a single invoice by ID (`GET /v1/invoices/{invoiceId}`).
   * Strictly validates and RFC 3986 percent-encodes `invoiceId`.
   */
  async getInvoice(invoiceId: string, options?: PaymosRequestOptions): Promise<PaymosInvoice> {
    const safeId = assertSafePathResourceId(invoiceId, "invoiceId");
    const data = await this.getJson(
      `/v1/invoices/${encodePathSegment(safeId)}`,
      undefined,
      options,
      false,
    );
    return validateInvoice(data);
  }

  /**
   * Lists permanent deposit payment channels (`GET /v1/payment-channels`).
   */
  async listPaymentChannels(
    params: ListPaymentChannelsParams = {},
    options?: PaymosRequestOptions,
  ): Promise<PaymosPaymentChannelListPage> {
    if (params.limit !== undefined) {
      validatePositiveSafeInt(params.limit, "limit");
    }
    const query: Record<string, string | number | readonly string[] | undefined> = {
      project_id: params.project_id,
      limit: params.limit,
      cursor: params.cursor,
      status: params.status ? [...params.status] : undefined,
      external_id: params.external_id,
    };
    const data = await this.getJson("/v1/payment-channels", query, options, false);
    return validatePaymentChannelListPage(data);
  }
}

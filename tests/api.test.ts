import { describe, expect, it, vi } from "vitest";
import {
  PaymosApiClient,
  PaymosApiError,
  PaymosConfigurationError,
  PaymosError,
  PaymosResponseError,
  buildPaymosDashboardProjectUrl,
  isSafePaymosExternalUrl,
  isValidProxyBaseUrl,
  normalizeProxyBaseUrl,
  resolveSafePaymosExternalUrl,
  sanitizeErrorText,
} from "../src/index.js";

describe("Proxy base URL & external link validation (H5, M2)", () => {
  it("accepts safe relative paths and HTTPS URLs and rejects unsafe schemes, '/', '//', punycode traversal, double-encoding, and '@' authority tricks", () => {
    expect(normalizeProxyBaseUrl("/api/paymos")).toBe("/api/paymos");
    expect(normalizeProxyBaseUrl("/api/proxy/paymos/")).toBe("/api/proxy/paymos");
    expect(normalizeProxyBaseUrl("https://backstage.example.com/api/paymos/")).toBe(
      "https://backstage.example.com/api/paymos",
    );

    const badProxyUrls = [
      "",
      "/",
      "///",
      "//evil.example/api/proxy/paymos",
      "/api//proxy/paymos",
      "https://backstage.example.com/api//proxy/paymos",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://backstage.example.com/api/proxy/paymos",
      "ftp://backstage.example.com/paymos",
      "https://user:pass@backstage.example.com/api/proxy/paymos",
      "https://@backstage.example.com/api/proxy/paymos",
      "https://:@backstage.example.com/api/proxy/paymos",
      "/api/proxy/../admin",
      "/api/proxy/%2e%2e/admin",
      "/api/proxy/%252e%252e/admin",
      "https://é.com/..",
      "https://üüüüü.com/%2e%2e/admin",
      "https://üüüüü.com/%2fadmin",
      "https://üüüüü.com/%252e%252e/admin",
      "https://üüüüü.com/%252fadmin",
      "/api/proxy/paymos?inject=1",
      "/api/proxy/paymos#frag",
      "/api/proxy/paymos\\evil",
      "/api/proxy/paymos\r\n",
    ];

    for (const bad of badProxyUrls) {
      expect(isValidProxyBaseUrl(bad), `isValidProxyBaseUrl(${bad}) must be false`).toBe(false);
      expect(() => normalizeProxyBaseUrl(bad), `normalize(${bad}) must throw`).toThrow(
        PaymosConfigurationError,
      );
      expect(
        () => new PaymosApiClient({ proxyBaseUrl: bad, fetchApi: { fetch: vi.fn() } }),
      ).toThrow(PaymosConfigurationError);
    }
  });

  it("strictly pins external Paymos links to https://app.paymos.io and https://checkout.paymos.io and rejects '@' in authority (M2, M5)", () => {
    expect(isSafePaymosExternalUrl("https://app.paymos.io/projects/prj_1")).toBe(true);
    expect(isSafePaymosExternalUrl("https://checkout.paymos.io/i/inv_1")).toBe(true);
    expect(resolveSafePaymosExternalUrl("https://CHECKOUT.PAYMOS.IO/i/inv_1")).toBe(
      "https://checkout.paymos.io/i/inv_1",
    );
    expect(buildPaymosDashboardProjectUrl("prj_1", "sandbox")).toBe(
      "https://app.paymos.io/projects/prj_1",
    );

    for (const unsafe of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "http://app.paymos.io/projects/prj_1",
      "https://evil.example/https://app.paymos.io",
      "https://app.paymos.io.evil.example/projects/prj_1",
      "https://user:pass@app.paymos.io/projects/prj_1",
      "https://@checkout.paymos.io/i/inv_1",
      "https://:@checkout.paymos.io/i/inv_1",
      "https://app.paymos.io:8443/projects/prj_1",
    ]) {
      expect(isSafePaymosExternalUrl(unsafe), `${unsafe} must fail external pinning`).toBe(false);
      expect(resolveSafePaymosExternalUrl(unsafe)).toBeNull();
    }
  });
});

describe("PaymosApiClient", () => {
  it("defaults discoveryPluginId to 'paymos' when proxyPath is omitted and supports 'proxy' + proxyPath cleanly (H1)", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      requestedUrls.push(url);

      if (url.endsWith("/v1/balances")) {
        return new Response(
          JSON.stringify([
            { currency: "USDT", available: "1250.50" },
            { currency: "XAUT", available: "0.750000" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/invoices?")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                invoice_id: "inv_74BPZFhr9qy9Uz2fbRkdJX",
                project_id: "prj_1",
                external_order_id: "ord-100",
                status: "paid",
                is_final: true,
                is_test: false,
                amount: "49.00",
                currency: "USDT",
                network: "TRC20",
                created_at: 1700000000,
              },
            ],
            next_cursor: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/v1/invoices/inv_74BPZFhr9qy9Uz2fbRkdJX")) {
        return new Response(
          JSON.stringify({
            invoice_id: "inv_74BPZFhr9qy9Uz2fbRkdJX",
            project_id: "prj_1",
            status: "paid",
            is_final: true,
            is_test: false,
            payment_url: "https://checkout.paymos.io/i/inv_74BPZFhr9qy9Uz2fbRkdJX",
            order: { external_id: "ord-100", amount: "49.00", currency: "USDT" },
            created_at: 1700000000,
            updated_at: 1700000010,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/payment-channels")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "pch_1",
                project_id: "prj_1",
                external_id: "cust-42",
                status: "active",
                is_accepting_payments: true,
                is_fully_provisioned: true,
                is_test: false,
                networks: [],
                created_at: 1700000000,
                updated_at: 1700000000,
              },
            ],
            next_cursor: "cur_2",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const discoveryApi = {
      getBaseUrl: vi.fn(async (pluginId: string) => `https://backstage.example.com/api/${pluginId}`),
    };

    const backendClient = new PaymosApiClient({
      discoveryApi,
      fetchApi: { fetch: fetchMock },
    });

    const balances = await backendClient.getBalances();
    expect(balances).toEqual([
      { currency: "USDT", available: "1250.50" },
      { currency: "XAUT", available: "0.750000" },
    ]);

    const invoices = await backendClient.listInvoices({
      status: ["paid_over", "paid"],
      project_id: "prj/a",
      limit: 50,
    });
    expect(invoices.items).toHaveLength(1);
    expect(invoices.next_cursor).toBeNull();

    const invoice = await backendClient.getInvoice("inv_74BPZFhr9qy9Uz2fbRkdJX");
    expect(invoice.invoice_id).toBe("inv_74BPZFhr9qy9Uz2fbRkdJX");

    const channels = await backendClient.listPaymentChannels({
      project_id: "prj_1",
      limit: 20,
      status: ["active"],
    });
    expect(channels.items[0]?.id).toBe("pch_1");
    expect(channels.next_cursor).toBe("cur_2");

    // Proxy-mode client with proxyPath routes through discoveryApi.getBaseUrl("proxy") + "/paymos"
    const proxyClient = new PaymosApiClient({
      discoveryApi,
      proxyPath: "/paymos",
      fetchApi: { fetch: fetchMock },
    });
    await proxyClient.getBalances();

    expect(requestedUrls).toEqual([
      "https://backstage.example.com/api/paymos/v1/balances",
      "https://backstage.example.com/api/paymos/v1/invoices?limit=50&project_id=prj%2Fa&status=paid&status=paid_over",
      "https://backstage.example.com/api/paymos/v1/invoices/inv_74BPZFhr9qy9Uz2fbRkdJX",
      "https://backstage.example.com/api/paymos/v1/payment-channels?limit=20&project_id=prj_1&status=active",
      "https://backstage.example.com/api/proxy/paymos/v1/balances",
    ]);

    expect(
      () => new PaymosApiClient({ discoveryPluginId: "../evil", fetchApi: { fetch: vi.fn() } }),
    ).toThrow(PaymosConfigurationError);
  });

  it("blocks path traversal and injection in getInvoice", async () => {
    const fetchMock = vi.fn();
    const client = new PaymosApiClient({ fetchApi: { fetch: fetchMock } });

    for (const badId of ["../balances", "inv_1/cancel", "inv_1?foo=bar", "inv_1#x", "", "inv 1"]) {
      await expect(client.getInvoice(badId)).rejects.toThrow(TypeError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("propagates AbortSignal cancellation and turns internal timeouts into HTTP 408 PaymosApiError (H2)", async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    const fetchMock = vi.fn();
    const client = new PaymosApiClient({ fetchApi: { fetch: fetchMock } });

    await expect(client.getBalances({ signal: preAborted.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const slowFetch = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    // External abort -> AbortError
    const inFlightController = new AbortController();
    const slowClient = new PaymosApiClient({ fetchApi: { fetch: slowFetch } });
    const pending = slowClient.listInvoices(
      { project_id: "prj_1" },
      { signal: inFlightController.signal },
    );
    inFlightController.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });

    // Internal timeout -> PaymosApiError(408)
    const timingOutClient = new PaymosApiClient({
      fetchApi: { fetch: slowFetch },
      timeoutMs: 25,
    });
    await expect(timingOutClient.getBalances()).rejects.toMatchObject({
      name: "PaymosApiError",
      status: 408,
      message: "Paymos proxy request timed out after 25ms.",
    });
  });

  it("sanitizes non-2xx errors, guards non-string ProblemDetails fields, and redacts underscore-adjacent keys/Bearer/quoted HMAC (M1, M8)", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          type: "about:blank",
          title: "Forbidden",
          status: 403,
          code: "payout_key_required",
          detail:
            'Balances require a Payout key. Rejected err_pk_live_secret123456 with HMAC-SHA256 "pk_live_secret123456:AAAA", Bearer "tok_secret_999", and err_whsec_leaked999.',
          trace_id: "trc_01",
        }),
        {
          status: 403,
          headers: {
            "Content-Type": "application/problem+json",
            "Set-Cookie": "session=super-secret-cookie",
            "Retry-After": "12",
          },
        },
      );
    });

    const client = new PaymosApiClient({ fetchApi: { fetch: fetchMock } });
    let caught: unknown;
    try {
      await client.getBalances();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PaymosApiError);
    const apiErr = caught as PaymosApiError;
    expect(apiErr.status).toBe(403);
    expect(apiErr.code).toBe("payout_key_required");
    expect(apiErr.traceId).toBe("trc_01");
    expect(apiErr.retryAfterSeconds).toBe(12);
    expect(apiErr.message).not.toContain("pk_live_secret123456");
    expect(apiErr.message).not.toContain("whsec_leaked999");
    expect(apiErr.message).not.toContain("tok_secret_999");
    expect(apiErr.message).toContain("[redacted");
    expect("headers" in apiErr).toBe(false);
    expect("rawBody" in apiErr).toBe(false);
    expect("cause" in apiErr).toBe(false);

    // M1: Non-string ProblemDetails fields MUST NOT crash or clobber HTTP 403 to 0
    const weirdProblemClient = new PaymosApiClient({
      fetchApi: {
        fetch: vi.fn(async () =>
          new Response(
            JSON.stringify({
              code: 12345,
              title: ["Forbidden"],
              detail: { nested: "bad" },
              trace_id: 999,
            }),
            { status: 403, headers: { "Content-Type": "application/problem+json" } },
          ),
        ),
      },
    });
    await expect(weirdProblemClient.getBalances()).rejects.toMatchObject({
      name: "PaymosApiError",
      status: 403,
      code: undefined,
      title: undefined,
      detail: undefined,
      traceId: undefined,
    });

    expect(sanitizeErrorText(null)).toBe("");
    expect(sanitizeErrorText(12345)).toBe("");
    expect(new PaymosError("x").cause).toBeUndefined();
  });

  it("routes getBalances through payoutProxyBaseUrl when configured and validates numeric query filters", async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      seenUrls.push(url);
      if (url.endsWith("/v1/balances")) {
        return new Response(JSON.stringify([{ currency: "USDT", available: "100.00" }]), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 });
    });

    const client = new PaymosApiClient({
      proxyBaseUrl: "/api/paymos",
      payoutProxyBaseUrl: "/api/paymos-payout",
      fetchApi: { fetch: fetchMock },
    });

    await client.getBalances();
    await client.listInvoices({
      project_id: "prj_1",
      created_from: 1700000000,
      created_to: 1700003600,
    });

    expect(seenUrls).toEqual([
      "/api/paymos-payout/v1/balances",
      "/api/paymos/v1/invoices?created_from=1700000000&created_to=1700003600&project_id=prj_1",
    ]);

    await expect(client.listInvoices({ limit: 0 })).rejects.toThrow(PaymosConfigurationError);
    await expect(client.listInvoices({ created_from: -1 })).rejects.toThrow(
      PaymosConfigurationError,
    );
    await expect(client.listInvoices({ created_to: Number.NaN })).rejects.toThrow(
      PaymosConfigurationError,
    );
  });

  it("rejects malformed JSON and invalid invoice item field types with PaymosResponseError (M5)", async () => {
    const badBalancesClient = new PaymosApiClient({
      fetchApi: {
        fetch: vi.fn(async () => new Response(JSON.stringify({ not: "an-array" }), { status: 200 })),
      },
    });
    await expect(badBalancesClient.getBalances()).rejects.toThrow(PaymosResponseError);

    const badInvoicesClient = new PaymosApiClient({
      fetchApi: {
        fetch: vi.fn(async () => new Response("not-json", { status: 200 })),
      },
    });
    await expect(badInvoicesClient.listInvoices()).rejects.toThrow(PaymosResponseError);

    // M5: validate external_order_id, is_final, is_test, network
    for (const badItem of [
      {
        invoice_id: "inv_1",
        project_id: "prj_1",
        external_order_id: 123,
        status: "paid",
        is_final: true,
        is_test: false,
        amount: "10.00",
        currency: "USDT",
        created_at: 1700000000,
      },
      {
        invoice_id: "inv_1",
        project_id: "prj_1",
        external_order_id: "ord-1",
        status: "paid",
        is_final: "yes",
        is_test: false,
        amount: "10.00",
        currency: "USDT",
        created_at: 1700000000,
      },
      {
        invoice_id: "inv_1",
        project_id: "prj_1",
        external_order_id: "ord-1",
        status: "paid",
        is_final: true,
        is_test: "no",
        amount: "10.00",
        currency: "USDT",
        created_at: 1700000000,
      },
      {
        invoice_id: "inv_1",
        project_id: "prj_1",
        external_order_id: "ord-1",
        status: "paid",
        is_final: true,
        is_test: false,
        network: { bad: true },
        amount: "10.00",
        currency: "USDT",
        created_at: 1700000000,
      },
    ]) {
      const malformedItemClient = new PaymosApiClient({
        fetchApi: {
          fetch: vi.fn(async () =>
            new Response(JSON.stringify({ items: [badItem], next_cursor: null }), { status: 200 }),
          ),
        },
      });
      await expect(malformedItemClient.listInvoices()).rejects.toThrow(PaymosResponseError);
    }
  });
});

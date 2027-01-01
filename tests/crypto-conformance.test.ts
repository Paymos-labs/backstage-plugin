import { describe, expect, it } from "vitest";
import {
  PAYMOS_ACCEPTED_ASSETS,
  PAYMOS_API_ORIGIN,
  PAYMOS_DEPOSIT_NETWORKS,
  PAYMOS_GOLD_BACKED_ASSETS,
  PAYMOS_STABLECOINS,
  PAYMOS_WITHDRAWAL_NETWORKS,
  PaymosConfigurationError,
} from "../src/index.js";
import {
  PAYMOS_TIMESTAMP_HEADER,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
  buildWebhookSignatureHeader,
  canonicalizeQuery,
  computeBodyHash,
  constantTimeEqual,
  createPaymosAuthHeaders,
  createSignedProxyHeaders,
  isValidPaymosUpstreamUrl,
  normalizePaymosUpstreamUrl,
  parseWebhookSignatureHeader,
  sha256Hex,
  signPaymosRequest,
  signWebhookPayload,
  verifyPaymosWebhook,
} from "../src/server.js";

// Official canonical conformance vectors from plugins/sdk-conformance/contract.json
const VECTOR_POST_SIGNING = {
  apiKey: "pk_test_key",
  apiSecret: "sk_test_secret",
  timestamp: "1700000000",
  method: "POST",
  path: "/v1/invoices",
  query: "",
  body: '{"amount":"10.00"}',
  bodySha256: "e9eb495accbce2a0e95bbe079b9f9e42ccae20371c1516e3ed3036d2a787cf53",
  signature: "AS+pbf8GlSGee9Oh5XhpasBpXB488AGEoqjDMx+dwak=",
  authorization: "HMAC-SHA256 pk_test_key:AS+pbf8GlSGee9Oh5XhpasBpXB488AGEoqjDMx+dwak=",
};

const VECTOR_POST_EMPTY_BODY = {
  apiKey: "pk_test_key",
  apiSecret: "sk_test_secret",
  timestamp: "1700000000",
  method: "POST",
  path: "/v1/invoices/inv_74BPZFhr9qy9Uz2fbRkdJX/cancel",
  query: "",
  body: "",
  bodySha256: "",
  signature: "3vOr/bIyVDPQWapX33E1H5tdzAseP+orHIX0q/HNuR8=",
  authorization: "HMAC-SHA256 pk_test_key:3vOr/bIyVDPQWapX33E1H5tdzAseP+orHIX0q/HNuR8=",
};

const VECTOR_GET_QUERY = {
  apiKey: "pk_test_key",
  apiSecret: "sk_test_secret",
  timestamp: "1700000000",
  method: "GET",
  path: "/v1/invoices",
  query: "?limit=50&project_id=prj%2Fa&status=paid&status=paid_over",
  body: "",
  signature: "O8M5GGSzzJAgj5w1jDViIWS4njJvohvnZi7+twuG+e0=",
};

const VECTOR_WEBHOOK = {
  secret: "whsec_test_secret",
  timestamp: 1700000000,
  now: 1700000000,
  toleranceSeconds: 300,
  rawBody:
    '{"event_id":"evt_123","event_type":"invoice.paid","version":1,"occurred_at":1700000000,"data":{"invoice_id":"inv_123"}}',
  signature: "8f62822925c2d12af1b822edcc1e9392ce064c20d003cbbc11f131485348005b",
  header:
    "t=1700000000,v1=ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff,v1=8f62822925c2d12af1b822edcc1e9392ce064c20d003cbbc11f131485348005b",
};

const TON_WEBHOOK_FIXTURES = [
  {
    name: "invoice_raw",
    secret: "whsec_sdk_fixture",
    now: 1700000000,
    header: "t=1700000000,v1=a4fa25190387f446a419bb30ab7e77845a420ca711044b55c4e2cc9cb0face4c",
    rawBody:
      '{"event_id":"evt_invoice_raw","event_type":"invoice.paid","version":1,"occurred_at":1700000000,"data":{"invoice_id":"inv_1","status":"paid","is_test":false,"payment":{"network":"TON","currency":"USDT","address":"0:ca6e321c7cce9ecedf0a8ca2492ec8592494aa5fb5ce0387dff96ef6af982a3e","contract_address":"0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe","expected":"10.50"}}}',
  },
  {
    name: "refund_friendly",
    secret: "whsec_sdk_fixture",
    now: 1700000000,
    header: "t=1700000000,v1=12091805f2b1ef4272463081317ebe8397d0f435f7cc614b28f621dd76af3a1b",
    rawBody:
      '{"event_id":"evt_refund_friendly","event_type":"withdrawal.completed","version":1,"occurred_at":1700000000,"data":{"withdrawal_id":"wdr_2","invoice_id":"inv_1","mode":"overpayment","external_order_id":"refund-order-1","status":"completed","is_final":true,"is_test":false,"amount":"10.50","currency":"USDT","network":"TON","destination_address":"UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA","first_sender":"UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA","created_at":1700000000,"completed_at":1700000000,"type":"refund","project_id":"prj_1"}}',
  },
  {
    name: "channel_deposit_friendly",
    secret: "whsec_sdk_fixture",
    now: 1700000000,
    header: "t=1700000000,v1=71d49447016c1f340b666a1b9098d8389347898e1bbf0eb43dda2b72ae0908c3",
    rawBody:
      '{"event_id":"evt_channel_deposit_friendly","event_type":"payment_channel.deposit.confirmed","version":1,"occurred_at":1700000000,"data":{"id":"pcd_1","status":"confirmed","is_test":false,"network":"TON","currency":"USDT","gross":"10.50","contract_address":"EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs","source_address":"UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA","destination_address":"UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA"}}',
  },
];

describe("Paymos product catalog constants", () => {
  it("pins 4 stablecoins, 1 gold-backed asset (XAUT), 13 deposit networks, 11 withdrawal networks, and single API origin", () => {
    expect(PAYMOS_API_ORIGIN).toBe("https://api.paymos.io");
    expect(PAYMOS_STABLECOINS).toEqual(["USDT", "USDC", "USD1", "DAI"]);
    expect(PAYMOS_GOLD_BACKED_ASSETS).toEqual(["XAUT"]);
    expect(PAYMOS_ACCEPTED_ASSETS).toEqual(["USDT", "USDC", "USD1", "DAI", "XAUT"]);
    expect(PAYMOS_DEPOSIT_NETWORKS).toHaveLength(13);
    expect(PAYMOS_WITHDRAWAL_NETWORKS).toHaveLength(11);
    expect(PAYMOS_DEPOSIT_NETWORKS).toContain("NEAR");
    expect(PAYMOS_DEPOSIT_NETWORKS).toContain("SUI");
    expect(PAYMOS_WITHDRAWAL_NETWORKS).not.toContain("NEAR");
    expect(PAYMOS_WITHDRAWAL_NETWORKS).not.toContain("SUI");
  });
});

describe("Official contract.json request signing vectors", () => {
  it("matches vector 1 (post_signing) verbatim", async () => {
    expect(await sha256Hex(VECTOR_POST_SIGNING.body)).toBe(VECTOR_POST_SIGNING.bodySha256);

    const signed = await signPaymosRequest({
      apiKey: VECTOR_POST_SIGNING.apiKey,
      apiSecret: VECTOR_POST_SIGNING.apiSecret,
      timestamp: VECTOR_POST_SIGNING.timestamp,
      method: VECTOR_POST_SIGNING.method,
      path: VECTOR_POST_SIGNING.path,
      query: VECTOR_POST_SIGNING.query,
      body: VECTOR_POST_SIGNING.body,
    });

    expect(signed.bodyHash).toBe(VECTOR_POST_SIGNING.bodySha256);
    expect(signed.signature).toBe(VECTOR_POST_SIGNING.signature);
    expect(signed.authorization).toBe(VECTOR_POST_SIGNING.authorization);
    expect(signed.headers.Authorization).toBe(VECTOR_POST_SIGNING.authorization);
    expect(signed.headers[PAYMOS_TIMESTAMP_HEADER]).toBe(VECTOR_POST_SIGNING.timestamp);
  });

  it("matches vector 2 (post_empty_body_signing) verbatim with empty string body hash", async () => {
    expect(await computeBodyHash("")).toBe("");
    expect(await computeBodyHash(new Uint8Array(0))).toBe("");

    const signed = await signPaymosRequest({
      apiKey: VECTOR_POST_EMPTY_BODY.apiKey,
      apiSecret: VECTOR_POST_EMPTY_BODY.apiSecret,
      timestamp: VECTOR_POST_EMPTY_BODY.timestamp,
      method: VECTOR_POST_EMPTY_BODY.method,
      path: VECTOR_POST_EMPTY_BODY.path,
      query: VECTOR_POST_EMPTY_BODY.query,
      body: VECTOR_POST_EMPTY_BODY.body,
    });

    expect(signed.bodyHash).toBe("");
    expect(signed.signature).toBe(VECTOR_POST_EMPTY_BODY.signature);
    expect(signed.authorization).toBe(VECTOR_POST_EMPTY_BODY.authorization);
  });

  it("matches vector 3 (get_query_signing) verbatim with RFC 3986 sorted query", async () => {
    const query = canonicalizeQuery({
      status: ["paid_over", "paid"],
      project_id: "prj/a",
      limit: 50,
    });
    expect(query).toBe(VECTOR_GET_QUERY.query);

    const signed = await signPaymosRequest({
      apiKey: VECTOR_GET_QUERY.apiKey,
      apiSecret: VECTOR_GET_QUERY.apiSecret,
      timestamp: VECTOR_GET_QUERY.timestamp,
      method: VECTOR_GET_QUERY.method,
      path: VECTOR_GET_QUERY.path,
      query,
      body: VECTOR_GET_QUERY.body,
    });

    expect(signed.bodyHash).toBe("");
    expect(signed.signature).toBe(VECTOR_GET_QUERY.signature);
    expect(signed.authorization).toBe(`HMAC-SHA256 pk_test_key:${VECTOR_GET_QUERY.signature}`);
  });

  it("validates timestamps (L5), raw string queries (M3), non-bytes bodies (M4), and query key/value types (L2)", async () => {
    // L5: reject 0, leading zeros, negative, and >12 digit timestamps
    for (const badTs of [0, -1, "0", "01700000000", "1000000000000", 1_000_000_000_000, "abc"]) {
      await expect(
        signPaymosRequest({
          apiKey: "pk_test_key",
          apiSecret: "sk_test_secret",
          timestamp: badTs,
          method: "GET",
          path: "/v1/invoices",
        }),
      ).rejects.toThrow(TypeError);
    }

    // M3: reject whitespace, backslash, and non-ASCII in raw string query
    for (const badQuery of ["?limit=10 20", "?a=b\\c", "?note=тест", "?a=1#frag", "?a=1\t2"]) {
      await expect(
        signPaymosRequest({
          apiKey: "pk_test_key",
          apiSecret: "sk_test_secret",
          timestamp: 1700000000,
          method: "GET",
          path: "/v1/invoices",
          query: badQuery,
        }),
      ).rejects.toThrow(TypeError);
    }

    // M4: reject plain objects instead of silently hashing empty bytes
    await expect(computeBodyHash({ amount: "10.00" } as unknown as string)).rejects.toThrow(
      TypeError,
    );
    await expect(
      signPaymosRequest({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "POST",
        path: "/v1/invoices",
        body: { amount: "10.00" } as unknown as string,
      }),
    ).rejects.toThrow(TypeError);

    // L2: reject empty keys and non-string/non-finite-number values in canonicalizeQuery
    expect(() => canonicalizeQuery({ "": "value" })).toThrow(TypeError);
    expect(() => canonicalizeQuery(new URLSearchParams([["", "value"]]))).toThrow(TypeError);
    expect(() => canonicalizeQuery({ limit: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalizeQuery({ limit: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() =>
      canonicalizeQuery({ flag: true as unknown as string }),
    ).toThrow(TypeError);
    expect(() =>
      canonicalizeQuery({ nested: [{} as unknown as string] }),
    ).toThrow(TypeError);
  });
});

describe("Backstage backend proxy signing helpers (H1, H4, L3)", () => {
  it("builds auth headers via createPaymosAuthHeaders and routes dual keys via createSignedProxyHeaders", async () => {
    const authHeaders = await createPaymosAuthHeaders({
      apiKey: VECTOR_POST_SIGNING.apiKey,
      apiSecret: VECTOR_POST_SIGNING.apiSecret,
      timestamp: VECTOR_POST_SIGNING.timestamp,
      method: "POST",
      path: "/v1/invoices",
      body: VECTOR_POST_SIGNING.body,
    });
    expect(authHeaders.Authorization).toBe(VECTOR_POST_SIGNING.authorization);
    expect(authHeaders[PAYMOS_TIMESTAMP_HEADER]).toBe(VECTOR_POST_SIGNING.timestamp);
    expect(authHeaders["Content-Type"]).toBe("application/json");
    expect(authHeaders["User-Agent"]).toMatch(/^paymos-backstage-plugin\/\d+\.\d+\.\d+$/);

    const invoicesProxy = await createSignedProxyHeaders({
      apiKey: "pk_test_key",
      apiSecret: "sk_test_secret",
      payoutApiKey: "rk_test_payout",
      payoutApiSecret: "sk_test_payout_secret",
      timestamp: 1700000000,
      method: "GET",
      path: "/v1/invoices",
      query: { status: ["paid_over", "paid"], project_id: "prj/a", limit: 50 },
    });
    expect(invoicesProxy.keyScope).toBe("payment");
    expect(invoicesProxy.path).toBe("/v1/invoices");
    expect(invoicesProxy.query).toBe(VECTOR_GET_QUERY.query);
    expect(invoicesProxy.signature).toBe(VECTOR_GET_QUERY.signature);
    expect(invoicesProxy.proxyHeaders["Content-Type"]).toBeUndefined();

    // H4: case-insensitive payout path matching (/v1/Balances still routes to rk_*)
    const balancesProxy = await createSignedProxyHeaders({
      apiKey: "pk_test_key",
      apiSecret: "sk_test_secret",
      payoutApiKey: "rk_test_payout",
      payoutApiSecret: "sk_test_payout_secret",
      timestamp: 1700000000,
      method: "GET",
      path: "/v1/Balances",
    });
    expect(balancesProxy.keyScope).toBe("payout");
    expect(balancesProxy.authorization.startsWith("HMAC-SHA256 rk_test_payout:")).toBe(true);
    expect(balancesProxy.proxyHeaders[PAYMOS_TIMESTAMP_HEADER]).toBe("1700000000");
  });

  it("enforces read-only GET default and blocks withdrawals unless explicitly opted in (H1)", async () => {
    await expect(
      createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "POST",
        path: "/v1/invoices",
        body: '{"amount":"10.00"}',
      }),
    ).rejects.toThrow(PaymosConfigurationError);

    for (const withdrawalPath of [
      "/v1/withdrawals",
      "/v1/withdrawals/wdr_1",
      "/v1/Withdrawals",
      "/v1/sandbox/withdrawals",
      "/v1/sandbox/withdrawals/wdr_1/simulate-completion",
    ]) {
      await expect(
        createSignedProxyHeaders({
          apiKey: "pk_test_key",
          apiSecret: "sk_test_secret",
          payoutApiKey: "rk_test_payout",
          payoutApiSecret: "sk_test_payout_secret",
          timestamp: 1700000000,
          method: "GET",
          path: withdrawalPath,
        }),
      ).rejects.toThrow(PaymosConfigurationError);
    }

    // Explicit opt-in succeeds
    const optedInPost = await createSignedProxyHeaders({
      apiKey: "pk_test_key",
      apiSecret: "sk_test_secret",
      timestamp: 1700000000,
      method: "POST",
      path: "/v1/invoices",
      body: '{"amount":"10.00"}',
      allowUnsafeMethods: true,
    });
    expect(optedInPost.signature).toBe(VECTOR_POST_SIGNING.signature);

    const optedInWithdrawal = await createSignedProxyHeaders({
      apiKey: "pk_test_key",
      apiSecret: "sk_test_secret",
      payoutApiKey: "rk_test_payout",
      payoutApiSecret: "sk_test_payout_secret",
      timestamp: 1700000000,
      method: "GET",
      path: "/v1/withdrawals",
      allowWithdrawals: true,
    });
    expect(optedInWithdrawal.keyScope).toBe("payout");
  });

  it("rejects '//', percent-encoded paths, non-ASCII paths, non-rk_ payoutApiKey, and control chars in userAgent (H4, L3)", async () => {
    for (const badPath of [
      "/admin/secrets",
      "/v1",
      "/v1/",
      "/v1//balances",
      "/v1/../admin",
      "/v1/invoices?a=1",
      "/v1/%62alances",
      "/v1/invoices/%00",
      "/v1/invoices/%0a",
      "/v1/invoices/%3f",
      "/v1/invoices/%23",
      "/v1/%2e%2e/x",
      "/v1/invoices/%2fadmin",
      "/v1/invoices/%5cadmin",
      "/v1/inv_é",
      "/v1/invoices ",
    ]) {
      await expect(
        createSignedProxyHeaders({
          apiKey: "pk_test_key",
          apiSecret: "sk_test_secret",
          timestamp: 1700000000,
          method: "GET",
          path: badPath,
        }),
        `Path "${badPath}" must be rejected`,
      ).rejects.toThrow(PaymosConfigurationError);
    }

    // L3: payoutApiKey must start with rk_
    await expect(
      createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        payoutApiKey: "pk_test_not_a_payout_key",
        payoutApiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "GET",
        path: "/v1/balances",
      }),
    ).rejects.toThrow(PaymosConfigurationError);

    // L3: reject control characters in userAgent
    await expect(
      createPaymosAuthHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "GET",
        path: "/v1/invoices",
        userAgent: "backstage\r\nX-Evil: 1",
      }),
    ).rejects.toThrow(PaymosConfigurationError);

    await expect(
      createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "GET",
        path: "/v1/invoices",
        userAgent: "backstage\nEvil",
      }),
    ).rejects.toThrow(PaymosConfigurationError);
  });
});

describe("Official contract.json webhook vector & hardened parser (L1, M4)", () => {
  it("matches vector 4 (webhook dual-v1) verbatim", async () => {
    const computed = await signWebhookPayload(
      VECTOR_WEBHOOK.secret,
      VECTOR_WEBHOOK.timestamp,
      VECTOR_WEBHOOK.rawBody,
    );
    expect(computed).toBe(VECTOR_WEBHOOK.signature);

    const result = await verifyPaymosWebhook({
      secret: VECTOR_WEBHOOK.secret,
      signatureHeader: VECTOR_WEBHOOK.header,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: VECTOR_WEBHOOK.now,
      toleranceSeconds: VECTOR_WEBHOOK.toleranceSeconds,
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.timestamp).toBe(VECTOR_WEBHOOK.timestamp);
      expect(result.matchedSignature).toBe(VECTOR_WEBHOOK.signature);
      expect(result.matchedIndex).toBe(1);
      expect(result.matchedSecretIndex).toBe(0);
      expect(result.signatureCount).toBe(2);
      expect(result.skewSeconds).toBe(0);
    }
  });

  it("verifies official contract.json TON webhook fixtures", async () => {
    for (const fixture of TON_WEBHOOK_FIXTURES) {
      const result = await verifyPaymosWebhook({
        secret: fixture.secret,
        signatureHeader: fixture.header,
        rawBody: fixture.rawBody,
        nowSeconds: fixture.now,
      });
      expect(result.valid, `TON fixture ${fixture.name} must verify`).toBe(true);
    }
  });

  it("supports dual-secret rotation via header v1 entries and via previousSecret/secret array", async () => {
    const header = await buildWebhookSignatureHeader({
      secret: "whsec_new_secret",
      secondarySecret: "whsec_old_secret",
      timestamp: 1700000000,
      rawBody: VECTOR_WEBHOOK.rawBody,
    });

    const withPrimary = await verifyPaymosWebhook({
      secret: "whsec_new_secret",
      signatureHeader: header,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: 1700000000,
    });
    expect(withPrimary.valid).toBe(true);

    const singleOldHeader = await buildWebhookSignatureHeader({
      secret: "whsec_old_secret",
      timestamp: 1700000000,
      rawBody: VECTOR_WEBHOOK.rawBody,
    });
    const rotatedCheck = await verifyPaymosWebhook({
      secret: "whsec_new_secret",
      previousSecret: "whsec_old_secret",
      signatureHeader: singleOldHeader,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: 1700000000,
    });
    expect(rotatedCheck).toMatchObject({ valid: true, matchedSecretIndex: 1 });

    const arrayCheck = await verifyPaymosWebhook({
      secret: ["whsec_new_secret", "whsec_old_secret"],
      signatureHeader: singleOldHeader,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: 1700000000,
    });
    expect(arrayCheck).toMatchObject({ valid: true, matchedSecretIndex: 1 });
  });

  it("verifies multi-byte UTF-8 bodies identically for string and Uint8Array inputs and rejects plain object rawBody (M4)", async () => {
    const utf8Body =
      '{"event_id":"evt_utf8","event_type":"invoice.paid","version":1,"occurred_at":1700000000,"data":{"note":"Оплата заказа 🚀 — 日本語テスト"}}';
    const rawBytes = new TextEncoder().encode(utf8Body);
    const header = await buildWebhookSignatureHeader({
      secret: "whsec_utf8_test",
      timestamp: 1700000000,
      rawBody: rawBytes,
    });

    const fromString = await verifyPaymosWebhook({
      secret: "whsec_utf8_test",
      signatureHeader: header,
      rawBody: utf8Body,
      nowSeconds: 1700000000,
    });
    const fromBytes = await verifyPaymosWebhook({
      secret: "whsec_utf8_test",
      signatureHeader: header,
      rawBody: rawBytes,
      nowSeconds: 1700000000,
    });
    expect(fromString.valid).toBe(true);
    expect(fromBytes.valid).toBe(true);

    await expect(
      verifyPaymosWebhook({
        secret: "whsec_utf8_test",
        signatureHeader: header,
        rawBody: { parsed: true } as unknown as string,
        nowSeconds: 1700000000,
      }),
    ).rejects.toThrow(TypeError);
  });

  it("fails closed on tampered body, expired/future timestamp, oversized header, >16 v1=, leading-zero t=, whitespace around =, and uppercase hex v1= (L1)", async () => {
    expect(PAYMOS_WEBHOOK_SIGNATURE_HEADER).toBe("X-Webhook-Signature");

    const tampered = await verifyPaymosWebhook({
      secret: VECTOR_WEBHOOK.secret,
      signatureHeader: VECTOR_WEBHOOK.header,
      rawBody: VECTOR_WEBHOOK.rawBody.replace("inv_123", "inv_999"),
      nowSeconds: VECTOR_WEBHOOK.now,
    });
    expect(tampered).toMatchObject({ valid: false, reason: "signature_mismatch" });

    const expired = await verifyPaymosWebhook({
      secret: VECTOR_WEBHOOK.secret,
      signatureHeader: VECTOR_WEBHOOK.header,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: VECTOR_WEBHOOK.now + 301,
      toleranceSeconds: 300,
    });
    expect(expired).toMatchObject({ valid: false, reason: "timestamp_skew", skewSeconds: 301 });

    const futureSkew = await verifyPaymosWebhook({
      secret: VECTOR_WEBHOOK.secret,
      signatureHeader: VECTOR_WEBHOOK.header,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: VECTOR_WEBHOOK.now - 301,
      toleranceSeconds: 300,
    });
    expect(futureSkew).toMatchObject({ valid: false, reason: "timestamp_skew", skewSeconds: 301 });

    const emptySecret = await verifyPaymosWebhook({
      secret: "   ",
      signatureHeader: VECTOR_WEBHOOK.header,
      rawBody: VECTOR_WEBHOOK.rawBody,
      nowSeconds: VECTOR_WEBHOOK.now,
    });
    expect(emptySecret).toMatchObject({ valid: false, reason: "empty_secret" });

    const tooManyV1 = `t=1700000000,${Array.from({ length: 17 }, () => `v1=${VECTOR_WEBHOOK.signature}`).join(",")}`;
    const oversizedHeader = `t=1700000000,v1=${VECTOR_WEBHOOK.signature},${"x=1,".repeat(600)}y=2`;

    for (const malformedHeader of [
      "",
      null,
      undefined,
      "t=1700000000",
      "v1=" + VECTOR_WEBHOOK.signature,
      "t=0,v1=" + VECTOR_WEBHOOK.signature,
      "t=01700000000,v1=" + VECTOR_WEBHOOK.signature,
      "t=1000000000000,v1=" + VECTOR_WEBHOOK.signature,
      "t = 1700000000,v1=" + VECTOR_WEBHOOK.signature,
      "t=1700000000,v1 = " + VECTOR_WEBHOOK.signature,
      "t=1700000000,v1=" + VECTOR_WEBHOOK.signature.toUpperCase(),
      "t=abc,v1=" + VECTOR_WEBHOOK.signature,
      "t=1700000000,t=1700000000,v1=" + VECTOR_WEBHOOK.signature,
      "t=1700000000,v1=nothex,v1=" + VECTOR_WEBHOOK.signature,
      "t=1700000000,v1=" + "a".repeat(63),
      "t=1700000000,garbage,v1=" + VECTOR_WEBHOOK.signature,
      tooManyV1,
      oversizedHeader,
    ]) {
      expect(parseWebhookSignatureHeader(malformedHeader), `Header should fail: ${String(malformedHeader).slice(0, 60)}`).toBeNull();
      const res = await verifyPaymosWebhook({
        secret: VECTOR_WEBHOOK.secret,
        signatureHeader: malformedHeader,
        rawBody: VECTOR_WEBHOOK.rawBody,
        nowSeconds: VECTOR_WEBHOOK.now,
      });
      expect(res).toMatchObject({ valid: false, reason: "malformed_header" });
    }

    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });
});

describe("Server upstream URL anti-SSRF & port validation (L4)", () => {
  it("accepts https://api.paymos.io (default, :443, and :1024-65535) and rejects privileged non-443 ports, private IPs, and internal hosts", () => {
    expect(isValidPaymosUpstreamUrl("https://api.paymos.io")).toBe(true);
    expect(isValidPaymosUpstreamUrl("https://api.paymos.io:443")).toBe(true);
    expect(isValidPaymosUpstreamUrl("https://api.paymos.io:8443")).toBe(true);
    expect(normalizePaymosUpstreamUrl("https://api.paymos.io/")).toBe("https://api.paymos.io");

    for (const bad of [
      "http://api.paymos.io",
      "https://api.paymos.io:22",
      "https://api.paymos.io:80",
      "https://api.paymos.io:1023",
      "https://localhost",
      "https://127.0.0.1",
      "https://169.254.169.254",
      "https://10.0.0.1",
      "https://[::1]",
      "https://[::ffff:127.0.0.1]",
      "https://metadata.internal",
      "https://api.paymos.io/v1",
      "https://user:pass@api.paymos.io",
    ]) {
      expect(isValidPaymosUpstreamUrl(bad), `Expected ${bad} to be rejected`).toBe(false);
      expect(() => normalizePaymosUpstreamUrl(bad)).toThrow();
    }
  });
});

# @paymos/backstage-plugin

Official **[Paymos](https://paymos.io)** plugin for **CNCF Backstage**. Surface unified asset balances and recent invoice activity directly on Backstage Software Catalog entity pages, backed by a zero-dependency Web Crypto server signing and webhook verification helper (`@paymos/backstage-plugin/server`).

## About Paymos

Paymos is a **custodial crypto payment processor** accepting **4 stablecoins** (`USDT`, `USDC`, `USD1`, `DAI`) and **1 gold-backed asset** (`XAUT`) into a unified merchant balance per asset (double-entry ledger).

- **Deposit networks (13 mainnet networks):** `TRC20`, `ERC20`, `BEP20`, `POLYGON`, `ARBITRUM`, `OPTIMISM`, `BASE`, `TON`, `AVAX`, `SOL`, `NEAR`, `PLASMA`, `SUI`
- **Withdrawal networks (11 mainnet networks):** `TRC20`, `ERC20`, `BEP20`, `POLYGON`, `ARBITRUM`, `OPTIMISM`, `BASE`, `TON`, `AVAX`, `SOL`, `PLASMA` (`NEAR` and `SUI` are deposit-only)
- **Single API origin:** `https://api.paymos.io` (`/v1/*`) for both Sandbox (`pk_test_*` / `rk_test_*`) and Production (`pk_live_*` / `rk_live_*`)
- **Pricing:** `1.0%` standard incoming processing fee (`0.3%` Enterprise on request) and `0%` Paymos withdrawal commission (a subsidised payout network fee applies)

### Documentation & Walkthroughs

- Website: [paymos.io](https://paymos.io)
- Overview Docs: [paymos.io/docs/overview](https://paymos.io/docs/overview)
- Server SDKs: [paymos.io/docs/server-sdks](https://paymos.io/docs/server-sdks)
- Webhooks Docs: [paymos.io/docs/webhooks](https://paymos.io/docs/webhooks)
- Pricing: [paymos.io/pricing](https://paymos.io/pricing)
- Video Walkthroughs:
  - [Paymos Product & Integration Walkthrough](https://www.youtube.com/watch?v=SU3B0VGn7ng)
  - [Paymos Merchant Setup & API Overview](https://www.youtube.com/watch?v=aHQfHszuRBo)

## Security Architecture

- **No secrets in browser bundles:** Frontend components and `PaymosApiClient` NEVER hold, accept, or transmit `apiSecret` or `webhookSecret`.
- **Signed Backstage backend plugin (New Backend System):** Paymos authenticates every Merchant API request with a fresh per-request HMAC-SHA256 signature (`X-Request-Timestamp` + `Authorization: HMAC-SHA256 <apiKey>:<signature>`), which cannot be configured as static headers in `@backstage/plugin-proxy-backend`. Mount a lightweight Backstage backend plugin at `/api/paymos` using `@paymos/backstage-plugin/server`, enforcing `GET`-only and an explicit read-only allowlist (`/v1/balances`, `/v1/invoices`, `/v1/invoices/:id`, `/v1/payment-channels`).
- **Read-only by default in `createSignedProxyHeaders`:** Rejects non-`GET` methods and `/v1/withdrawals*` unless explicitly opted into (`allowUnsafeMethods: true` / `allowWithdrawals: true`), and supports separate Payment (`pk_*`) and Payout (`rk_*`) keys (Paymos requires a Payout key for `GET /v1/balances`).
- **Fail-closed webhook verification (`verifyPaymosWebhook`):** Verifies `X-Webhook-Signature` (`t=<unix>,v1=<hex>`) with constant-time byte comparison, bounded replay window (`300s` default), and dual-secret rotation support.
- **Strictly pinned external links:** UI links render with `rel="noopener noreferrer"` and are pinned strictly to `https://app.paymos.io` and `https://checkout.paymos.io`.

## Installation

```bash
npm install @paymos/backstage-plugin
```

`react >= 18.0.0` is an optional peer dependency (required only for frontend components; backend-only installs importing `@paymos/backstage-plugin/server` have zero React dependency and zero runtime dependencies).

## Quick Start

### 1. Configure Credentials in `app-config.yaml`

Store Paymos API credentials strictly in Backstage backend configuration (read from environment variables):

```yaml
paymos:
  apiKey: ${PAYMOS_API_KEY}                    # Payment key (pk_live_* or pk_test_*)
  apiSecret: ${PAYMOS_API_SECRET}              # Kept strictly server-side
  payoutApiKey: ${PAYMOS_PAYOUT_API_KEY}       # Optional Payout key (rk_live_* or rk_test_*) for GET /v1/balances
  payoutApiSecret: ${PAYMOS_PAYOUT_API_SECRET} # Optional Payout secret
  webhookSecret: ${PAYMOS_WEBHOOK_SECRET}      # Optional whsec_* for webhook ingestion
```

### 2. Register the Read-Only Backstage Backend Plugin (`/api/paymos`)

Create a Backstage New Backend System plugin (`packages/backend/src/plugins/paymos.ts`) that signs only allowlisted read-only `GET` routes with `createSignedProxyHeaders`:

```ts
import { coreServices, createBackendPlugin } from "@backstage/backend-plugin-api";
import express from "express";
import {
  PAYMOS_API_ORIGIN,
  PaymosConfigurationError,
  createSignedProxyHeaders,
} from "@paymos/backstage-plugin/server";

const ALLOWED_READ_ONLY_PATHS = [
  /^\/v1\/balances$/,
  /^\/v1\/invoices$/,
  /^\/v1\/invoices\/[A-Za-z0-9_-]{1,128}$/,
  /^\/v1\/payment-channels$/,
];

const UPSTREAM_CLIENT_ERRORS: Record<
  number,
  { title: string; code: string; detail: string }
> = {
  400: { title: "Bad Request", code: "bad_request", detail: "Invalid Paymos request." },
  401: { title: "Unauthorized", code: "unauthorized", detail: "Paymos upstream authentication failed." },
  403: { title: "Forbidden", code: "forbidden", detail: "Paymos route is not permitted for the configured API key." },
  404: { title: "Not Found", code: "not_found", detail: "Requested Paymos resource was not found." },
  429: { title: "Too Many Requests", code: "rate_limited", detail: "Paymos API rate limit exceeded; retry later." },
};

export const paymosBackendPlugin = createBackendPlugin({
  pluginId: "paymos",
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
      },
      async init({ httpRouter, config, logger }) {
        const apiKey = config.getString("paymos.apiKey");
        const apiSecret = config.getString("paymos.apiSecret");
        const payoutApiKey = config.getOptionalString("paymos.payoutApiKey");
        const payoutApiSecret = config.getOptionalString("paymos.payoutApiSecret");

        const router = express.Router();

        router.get(
          ["/v1/balances", "/v1/invoices", "/v1/invoices/:id", "/v1/payment-channels"],
          async (req, res, next) => {
            try {
              const upstreamPath = req.path;
              if (!ALLOWED_READ_ONLY_PATHS.some((pattern) => pattern.test(upstreamPath))) {
                res
                  .status(403)
                  .set({
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "no-store",
                  })
                  .type("application/problem+json; charset=utf-8")
                  .json({
                    type: "https://paymos.io/docs/errors/codes#forbidden",
                    title: "Forbidden",
                    status: 403,
                    detail: "Paymos route is not permitted.",
                    code: "forbidden",
                  });
                return;
              }

              const queryParams = new URL(req.originalUrl, "http://localhost").searchParams;
              const signed = await createSignedProxyHeaders({
                apiKey,
                apiSecret,
                payoutApiKey,
                payoutApiSecret,
                method: "GET",
                path: upstreamPath,
                query: queryParams,
              });

              const upstream = await fetch(`${PAYMOS_API_ORIGIN}${signed.path}${signed.query}`, {
                method: "GET",
                headers: signed.proxyHeaders,
              });

              if (!upstream.ok) {
                logger.warn("Paymos upstream request failed", {
                  path: signed.path,
                  status: upstream.status,
                });
                if (upstream.status >= 500) {
                  res
                    .status(502)
                    .set({
                      "X-Content-Type-Options": "nosniff",
                      "Cache-Control": "no-store",
                    })
                    .type("application/problem+json; charset=utf-8")
                    .json({
                      type: "https://paymos.io/docs/errors/codes#upstream_error",
                      title: "Bad Gateway",
                      status: 502,
                      detail: "Paymos upstream API request failed.",
                      code: "upstream_error",
                    });
                  return;
                }
                const mapped = UPSTREAM_CLIENT_ERRORS[upstream.status] ?? UPSTREAM_CLIENT_ERRORS[400];
                const status = UPSTREAM_CLIENT_ERRORS[upstream.status] ? upstream.status : 400;
                res
                  .status(status)
                  .set({
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "no-store",
                  })
                  .type("application/problem+json; charset=utf-8")
                  .json({
                    type: `https://paymos.io/docs/errors/codes#${mapped.code}`,
                    title: mapped.title,
                    status,
                    detail: mapped.detail,
                    code: mapped.code,
                  });
                return;
              }

              const body = await upstream.text();
              res
                .status(upstream.status)
                .set({
                  "X-Content-Type-Options": "nosniff",
                  "Cache-Control": "no-store",
                })
                .type("application/json; charset=utf-8")
                .send(body);
            } catch (error) {
              if (error instanceof PaymosConfigurationError || error instanceof TypeError) {
                res
                  .status(400)
                  .set({
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "no-store",
                  })
                  .type("application/problem+json; charset=utf-8")
                  .json({
                    type: "https://paymos.io/docs/errors/codes#bad_request",
                    title: "Bad Request",
                    status: 400,
                    detail: "Invalid Paymos proxy request.",
                    code: "bad_request",
                  });
                return;
              }
              next(error);
            }
          },
        );

        httpRouter.use(router);
      },
    });
  },
});

// In packages/backend/src/index.ts:
// backend.add(paymosBackendPlugin);
```

> **Note on Balances (`GET /v1/balances`):** By design, Paymos restricts `GET /v1/balances` to Payout (`rk_*`) keys. If your Backstage backend only configures a Payment (`pk_*`) key, `EntityPaymosOverviewCard` degrades gracefully—showing recent project invoices alongside an informational notice in the Balances section.

### 3. Annotate Your Catalog Entity (`catalog-info.yaml`)

Add `paymos.io/project-id` (and optionally `paymos.io/environment: live | sandbox`, defaulting to `live`) to any Backstage component or system:

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: checkout-service
  description: Custodial stablecoin and XAUT checkout backend
  annotations:
    paymos.io/project-id: prj_74BPZFhr9qy9Uz2fbRkdJX
    paymos.io/environment: live
spec:
  type: service
  lifecycle: production
  owner: team-payments
```

### 4. Add `EntityPaymosOverviewCard` to Your Entity Page

```tsx
import { useMemo } from "react";
import { EntitySwitch } from "@backstage/plugin-catalog";
import { useEntity } from "@backstage/plugin-catalog-react";
import { discoveryApiRef, fetchApiRef, useApi } from "@backstage/core-plugin-api";
import {
  EntityPaymosOverviewCard,
  PaymosApiClient,
  isPaymosAvailable,
} from "@paymos/backstage-plugin";

export function PaymosEntityCard() {
  const { entity } = useEntity();
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  // Resolves `/api/paymos` via `discoveryApi.getBaseUrl("paymos")` by default.
  // If routing through a custom signing gateway behind Backstage proxy, pass:
  //   new PaymosApiClient({ discoveryApi, fetchApi, discoveryPluginId: "proxy", proxyPath: "/paymos" })
  const client = useMemo(
    () => new PaymosApiClient({ discoveryApi, fetchApi }),
    [discoveryApi, fetchApi],
  );

  return <EntityPaymosOverviewCard entity={entity} client={client} invoiceLimit={10} />;
}

// Inside EntityPage.tsx overview grid:
// <EntitySwitch>
//   <EntitySwitch.Case if={isPaymosAvailable}>
//     <Grid item md={6} xs={12}>
//       <PaymosEntityCard />
//     </Grid>
//   </EntitySwitch.Case>
// </EntitySwitch>
```

### 5. Verify Paymos Webhooks on the Backstage Backend

```ts
import {
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
  verifyPaymosWebhook,
} from "@paymos/backstage-plugin/server";

const verification = await verifyPaymosWebhook({
  secret: process.env.PAYMOS_WEBHOOK_SECRET,
  previousSecret: process.env.PAYMOS_WEBHOOK_PREVIOUS_SECRET, // optional during 24h rotation grace window
  signatureHeader: req.header(PAYMOS_WEBHOOK_SIGNATURE_HEADER),
  rawBody: rawRequestBytes, // exact UTF-8 string or Uint8Array before JSON parsing
  toleranceSeconds: 300,
});

if (!verification.valid) {
  return res
    .status(401)
    .set({
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    })
    .type("application/problem+json; charset=utf-8")
    .json({
      type: "https://paymos.io/docs/errors/codes#unauthorized",
      title: "Unauthorized",
      status: 401,
      detail: "Invalid Paymos webhook signature.",
      code: "unauthorized",
    });
}
```

## API Reference

### Frontend Package (`@paymos/backstage-plugin`)

- **Annotations:** `PAYMOS_PROJECT_ID_ANNOTATION`, `PAYMOS_ENVIRONMENT_ANNOTATION`, `isPaymosAvailable(entity)`, `getPaymosEntityConfig(entity)`, `tryGetPaymosEntityConfig(entity)`, `isValidPaymosProjectId(value)`, `isValidPaymosEnvironment(value)`
- **API Client:** `PaymosApiClient` (`getBalances`, `listInvoices`, `getInvoice`, `listPaymentChannels`; supports `discoveryPluginId`, `proxyPath`, `proxyBaseUrl`, `payoutProxyBaseUrl`, `timeoutMs`), `PaymosApiError`, `PaymosConfigurationError`, `PaymosAnnotationError`, `PaymosResponseError`
- **Components:** `EntityPaymosOverviewCard`, `PaymosStatusBadge`
- **URL & Security Helpers:** `isValidProxyBaseUrl`, `normalizeProxyBaseUrl`, `isSafePaymosExternalUrl`, `resolveSafePaymosExternalUrl`, `buildPaymosDashboardProjectUrl`, `buildPaymosDashboardInvoiceUrl`
- **Constants:** `PAYMOS_API_ORIGIN`, `PAYMOS_DASHBOARD_ORIGIN`, `PAYMOS_CHECKOUT_ORIGIN`, `PAYMOS_DEFAULT_BACKEND_PLUGIN_ID`, `PAYMOS_STABLECOINS`, `PAYMOS_GOLD_BACKED_ASSETS`, `PAYMOS_ACCEPTED_ASSETS`, `PAYMOS_DEPOSIT_NETWORKS`, `PAYMOS_WITHDRAWAL_NETWORKS`, `PAYMOS_INVOICE_STATUSES`

### Server / Backend Export (`@paymos/backstage-plugin/server`)

- **Request Signing:** `signPaymosRequest`, `createPaymosAuthHeaders`, `createSignedProxyHeaders`, `canonicalizeQuery`, `computeBodyHash`, `sha256Hex`
- **Webhook Verification:** `verifyPaymosWebhook`, `parseWebhookSignatureHeader`, `signWebhookPayload`, `buildWebhookSignatureHeader`, `constantTimeEqual`
- **Upstream Validation:** `isValidPaymosUpstreamUrl`, `normalizePaymosUpstreamUrl`
- **Errors:** `PaymosError`, `PaymosConfigurationError` (cross-entrypoint `instanceof`-safe across ESM and CJS bundles)

## License

MIT — Copyright (c) 2026 Paymos Labs

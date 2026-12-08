export const PAYMOS_PLUGIN_VERSION = "1.0.0";
export const PAYMOS_USER_AGENT = `paymos-backstage-plugin/${PAYMOS_PLUGIN_VERSION}`;

/** Single Paymos Merchant API origin used for both Sandbox (`pk_test_*`/`rk_test_*`) and Production (`pk_live_*`/`rk_live_*`). */
export const PAYMOS_API_ORIGIN = "https://api.paymos.io";

/** Official Paymos Merchant Dashboard origin. */
export const PAYMOS_DASHBOARD_ORIGIN = "https://app.paymos.io";

/** Official Paymos Hosted Checkout origin. */
export const PAYMOS_CHECKOUT_ORIGIN = "https://checkout.paymos.io";

/** Strictly pinned external link origins rendered by Backstage UI components. */
export const PAYMOS_ALLOWED_EXTERNAL_ORIGINS = [
  PAYMOS_DASHBOARD_ORIGIN,
  PAYMOS_CHECKOUT_ORIGIN,
] as const;

/** Default Backstage backend plugin ID for `discoveryApi.getBaseUrl(...)` (New Backend System). */
export const PAYMOS_DEFAULT_BACKEND_PLUGIN_ID = "paymos";

/** Default Backstage backend proxy path for frontend Paymos API requests when `discoveryApi` is omitted. */
export const PAYMOS_DEFAULT_PROXY_PATH = "/api/proxy/paymos";

/** Default mount subpath appended to `discoveryApi.getBaseUrl("proxy")` when using the proxy plugin. */
export const PAYMOS_DEFAULT_DISCOVERY_SUBPATH = "/paymos";

/** Backstage API reference identifier for the Paymos frontend API client. */
export const PAYMOS_API_REF_ID = "plugin.paymos.service";

/** Canonical Paymos request timestamp header (`X-Request-Timestamp`). */
export const PAYMOS_TIMESTAMP_HEADER = "X-Request-Timestamp";

/** Canonical Paymos webhook signature header (`X-Webhook-Signature`). */
export const PAYMOS_WEBHOOK_SIGNATURE_HEADER = "X-Webhook-Signature";

/** Default webhook replay tolerance in seconds (5 minutes). */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

/** Minimum allowed webhook replay tolerance in seconds. */
export const MIN_WEBHOOK_TOLERANCE_SECONDS = 0;

/** Maximum allowed webhook replay tolerance in seconds (24 hours). */
export const MAX_WEBHOOK_TOLERANCE_SECONDS = 86_400;

/** Accepted stablecoins (4). XAUT is gold-backed and listed separately. */
export const PAYMOS_STABLECOINS = ["USDT", "USDC", "USD1", "DAI"] as const;

/** Accepted gold-backed asset (1). */
export const PAYMOS_GOLD_BACKED_ASSETS = ["XAUT"] as const;

/** All 5 accepted crypto assets (4 stablecoins + 1 gold-backed asset). */
export const PAYMOS_ACCEPTED_ASSETS = [
  ...PAYMOS_STABLECOINS,
  ...PAYMOS_GOLD_BACKED_ASSETS,
] as const;

/** All 13 mainnet networks supported for deposits. */
export const PAYMOS_DEPOSIT_NETWORKS = [
  "TRC20",
  "ERC20",
  "BEP20",
  "POLYGON",
  "ARBITRUM",
  "OPTIMISM",
  "BASE",
  "TON",
  "AVAX",
  "SOL",
  "NEAR",
  "PLASMA",
  "SUI",
] as const;

/** All 11 mainnet networks supported for withdrawals (NEAR and SUI are deposit-only). */
export const PAYMOS_WITHDRAWAL_NETWORKS = [
  "TRC20",
  "ERC20",
  "BEP20",
  "POLYGON",
  "ARBITRUM",
  "OPTIMISM",
  "BASE",
  "TON",
  "AVAX",
  "SOL",
  "PLASMA",
] as const;

/** Canonical Paymos invoice statuses. */
export const PAYMOS_INVOICE_STATUSES = [
  "awaiting_client",
  "awaiting_payment",
  "confirming",
  "underpaid_waiting",
  "paid",
  "paid_over",
  "underpaid",
  "expired",
  "cancelled",
] as const;

/** Supported Backstage entity environment annotation values. */
export const PAYMOS_ENVIRONMENTS = ["live", "sandbox"] as const;

import type {
  PAYMOS_ACCEPTED_ASSETS,
  PAYMOS_DEPOSIT_NETWORKS,
  PAYMOS_ENVIRONMENTS,
  PAYMOS_GOLD_BACKED_ASSETS,
  PAYMOS_INVOICE_STATUSES,
  PAYMOS_STABLECOINS,
  PAYMOS_WITHDRAWAL_NETWORKS,
} from "./constants.js";

export type PaymosStablecoin = (typeof PAYMOS_STABLECOINS)[number];
export type PaymosGoldBackedAsset = (typeof PAYMOS_GOLD_BACKED_ASSETS)[number];
export type PaymosAcceptedAsset = (typeof PAYMOS_ACCEPTED_ASSETS)[number];
export type PaymosDepositNetwork = (typeof PAYMOS_DEPOSIT_NETWORKS)[number] | (string & {});
export type PaymosWithdrawalNetwork = (typeof PAYMOS_WITHDRAWAL_NETWORKS)[number] | (string & {});
export type PaymosInvoiceStatus = (typeof PAYMOS_INVOICE_STATUSES)[number] | (string & {});
export type PaymosEnvironment = (typeof PAYMOS_ENVIRONMENTS)[number];

/** Normalized status names accepted by `PaymosStatusBadge` in addition to raw Paymos wire statuses. */
export type PaymosBadgeStatus =
  | PaymosInvoiceStatus
  | "pending"
  | "overpaid"
  | "active"
  | "blocked"
  | "provisioning";

/** Structurally compatible with `@backstage/catalog-model`'s `Entity`. */
export interface PaymosCatalogEntity {
  readonly apiVersion?: string;
  readonly kind?: string;
  readonly metadata?: {
    readonly name?: string;
    readonly namespace?: string;
    readonly title?: string;
    readonly description?: string;
    readonly annotations?: Readonly<Record<string, string | undefined>>;
  };
}

/** Parsed and validated Paymos configuration extracted from Backstage entity annotations. */
export interface PaymosEntityConfig {
  readonly projectId: string;
  readonly environment: PaymosEnvironment;
  readonly hasExplicitEnvironment: boolean;
}

/** Structurally compatible with `@backstage/core-plugin-api`'s `DiscoveryApi`. */
export interface PaymosDiscoveryApi {
  getBaseUrl(pluginId: string): Promise<string>;
}

/** Structurally compatible with `@backstage/core-plugin-api`'s `FetchApi`. */
export interface PaymosFetchApi {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

/** Unified merchant asset balance returned by `GET /v1/balances`. */
export interface PaymosBalance {
  readonly currency: string;
  readonly available: string;
}

export interface PaymosInvoiceProduct {
  readonly title: string;
  readonly description?: string | null;
  readonly quantity: number;
  readonly unit_amount: string;
}

export interface PaymosInvoiceOrder {
  readonly external_id: string;
  readonly client_id?: string;
  readonly amount: string;
  readonly currency: string;
  readonly network?: PaymosDepositNetwork;
  readonly products?: readonly PaymosInvoiceProduct[];
}

export interface PaymosInvoiceTransfer {
  readonly tx_hash: string;
  readonly amount: string;
  readonly status: "confirming" | "confirmed" | (string & {});
  readonly created_at: number;
  readonly confirmed_at?: number;
  readonly required_confirmations?: number;
  readonly estimated_confirmation_at?: number;
  readonly explorer_url?: string;
}

export interface PaymosInvoicePayment {
  readonly currency: string;
  readonly network: PaymosDepositNetwork;
  readonly chain_id?: number;
  readonly contract_address?: string;
  readonly expected: string;
  readonly address?: string;
  readonly exchange_rate?: string;
  readonly paid?: string;
  readonly remaining?: string;
  readonly fee?: string;
  readonly net?: string;
  readonly transfers?: readonly PaymosInvoiceTransfer[];
}

export interface PaymosInvoice {
  readonly invoice_id: string;
  readonly project_id: string;
  readonly status: PaymosInvoiceStatus;
  readonly is_final: boolean;
  readonly is_test: boolean;
  readonly payment_url?: string;
  readonly order: PaymosInvoiceOrder;
  readonly payment?: PaymosInvoicePayment;
  readonly created_at: number;
  readonly updated_at: number;
  readonly expires_at?: number;
  readonly completed_at?: number;
  readonly paid_late_at?: number | null;
}

export interface PaymosInvoiceListItem {
  readonly invoice_id: string;
  readonly project_id: string;
  readonly external_order_id: string;
  readonly client_id?: string;
  readonly status: PaymosInvoiceStatus;
  readonly is_final: boolean;
  readonly is_test: boolean;
  readonly amount: string;
  readonly currency: string;
  readonly network?: PaymosDepositNetwork;
  readonly payment_url?: string;
  readonly created_at: number;
  readonly expires_at?: number;
  readonly completed_at?: number;
  readonly paid_late_at?: number | null;
}

export interface PaymosInvoiceListPage {
  readonly items: readonly PaymosInvoiceListItem[];
  readonly next_cursor: string | null;
}

export interface ListInvoicesParams {
  readonly project_id?: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly status?: readonly PaymosInvoiceStatus[];
  readonly external_order_id?: string;
  readonly created_from?: number;
  readonly created_to?: number;
}

export type PaymosPaymentChannelStatus = "active" | "blocked" | "provisioning" | (string & {});

export interface PaymosPaymentChannelToken {
  readonly symbol: string;
  readonly minimum_deposit?: string;
}

export interface PaymosPaymentChannelNetwork {
  readonly network: PaymosDepositNetwork;
  readonly status: "provisioning" | "active" | (string & {});
  readonly address?: string;
  readonly tokens: readonly PaymosPaymentChannelToken[];
}

export interface PaymosPaymentChannel {
  readonly id: string;
  readonly project_id: string;
  readonly external_id: string;
  readonly status: PaymosPaymentChannelStatus;
  readonly is_accepting_payments: boolean;
  readonly is_fully_provisioned: boolean;
  readonly is_test: boolean;
  readonly applied_fee_percent?: number;
  readonly customer_fee_percent?: number;
  readonly networks: readonly PaymosPaymentChannelNetwork[];
  readonly created_at: number;
  readonly updated_at: number;
}

export interface PaymosPaymentChannelListPage {
  readonly items: readonly PaymosPaymentChannel[];
  readonly next_cursor: string | null;
}

export interface ListPaymentChannelsParams {
  readonly project_id?: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly status?: readonly PaymosPaymentChannelStatus[];
  readonly external_id?: string;
}

export interface PaymosRequestOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface PaymosProblemErrorItem {
  readonly code: string;
  readonly field?: string | null;
  readonly message: string;
}

export interface PaymosProblemDetails {
  readonly type?: string;
  readonly title?: string;
  readonly status?: number;
  readonly detail?: string;
  readonly code?: string;
  readonly field?: string | null;
  readonly errors?: readonly PaymosProblemErrorItem[];
  readonly trace_id?: string;
}

export interface PaymosApi {
  getBalances(options?: PaymosRequestOptions): Promise<PaymosBalance[]>;
  listInvoices(
    params?: ListInvoicesParams,
    options?: PaymosRequestOptions,
  ): Promise<PaymosInvoiceListPage>;
  getInvoice(invoiceId: string, options?: PaymosRequestOptions): Promise<PaymosInvoice>;
  listPaymentChannels(
    params?: ListPaymentChannelsParams,
    options?: PaymosRequestOptions,
  ): Promise<PaymosPaymentChannelListPage>;
}

export interface PaymosWebhookEvent<T = Record<string, unknown>> {
  readonly event_id: string;
  readonly event_type: string;
  readonly version: number;
  readonly occurred_at: number;
  readonly data: T;
}

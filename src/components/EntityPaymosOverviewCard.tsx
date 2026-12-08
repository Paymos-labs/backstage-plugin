import { useCallback, useEffect, useState, type CSSProperties } from "react";
import {
  PAYMOS_ENVIRONMENT_ANNOTATION,
  PAYMOS_PROJECT_ID_ANNOTATION,
  tryGetPaymosEntityConfig,
} from "../annotations.js";
import {
  PAYMOS_ACCEPTED_ASSETS,
  PAYMOS_GOLD_BACKED_ASSETS,
  PAYMOS_STABLECOINS,
} from "../constants.js";
import { PaymosApiError, sanitizeErrorText } from "../errors.js";
import type {
  PaymosApi,
  PaymosBalance,
  PaymosCatalogEntity,
  PaymosInvoiceListItem,
} from "../types.js";
import {
  buildPaymosDashboardInvoiceUrl,
  buildPaymosDashboardProjectUrl,
  resolveSafePaymosExternalUrl,
} from "../urls.js";
import { PaymosStatusBadge } from "./PaymosStatusBadge.js";

export interface EntityPaymosOverviewCardProps {
  /** Backstage catalog entity annotated with `paymos.io/project-id`. */
  readonly entity: PaymosCatalogEntity;
  /** Proxy-backed Paymos API client (`PaymosApiClient`). */
  readonly client: PaymosApi;
  /** Maximum number of recent invoices to fetch and display (default: 10, clamped 1..50). */
  readonly invoiceLimit?: number;
  /** Optional card heading (default: `"Paymos Payments"`). */
  readonly title?: string;
  readonly className?: string;
}

interface OverviewState {
  readonly loading: boolean;
  readonly balances: readonly PaymosBalance[];
  readonly balancesNotice: string | null;
  readonly invoices: readonly PaymosInvoiceListItem[];
  readonly error: string | null;
}

const STABLECOIN_SET = new Set<string>(PAYMOS_STABLECOINS);
const GOLD_BACKED_SET = new Set<string>(PAYMOS_GOLD_BACKED_ASSETS);

function getAssetCategoryLabel(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (GOLD_BACKED_SET.has(upper)) return "Gold-backed";
  if (STABLECOIN_SET.has(upper)) return "Stablecoin";
  return "Asset";
}

function clampInvoiceLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 10;
  return Math.min(50, Math.max(1, Math.trunc(limit)));
}

function formatTimestamp(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return "—";
  }
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function mergeUnifiedBalances(balances: readonly PaymosBalance[]): readonly PaymosBalance[] {
  const bySymbol = new Map<string, string>();
  for (const entry of balances) {
    bySymbol.set(entry.currency.trim().toUpperCase(), entry.available);
  }
  const ordered: PaymosBalance[] = [];
  for (const symbol of PAYMOS_ACCEPTED_ASSETS) {
    ordered.push({
      currency: symbol,
      available: bySymbol.get(symbol) ?? "0.00",
    });
    bySymbol.delete(symbol);
  }
  for (const [currency, available] of bySymbol.entries()) {
    ordered.push({ currency, available });
  }
  return ordered;
}

function formatClientError(error: unknown): string {
  if (error instanceof PaymosApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return sanitizeErrorText(error.message);
  }
  return "Unable to load Paymos data from the Backstage backend.";
}

const cardStyle: CSSProperties = {
  border: "1px solid var(--bui-border, rgba(128, 128, 128, 0.25))",
  borderRadius: "10px",
  padding: "20px",
  backgroundColor: "var(--bui-bg-surface, transparent)",
  fontFamily: "inherit",
};

const headerStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  marginBottom: "16px",
};

const metaRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "8px",
};

const projectCodeStyle: CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  fontSize: "12px",
  padding: "2px 8px",
  borderRadius: "6px",
  backgroundColor: "rgba(128, 128, 128, 0.12)",
};

const sectionHeadingStyle: CSSProperties = {
  margin: "16px 0 8px",
  fontSize: "13px",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  opacity: 0.78,
};

const balanceGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
  gap: "10px",
  marginBottom: "16px",
};

const balanceTileStyle: CSSProperties = {
  border: "1px solid var(--bui-border, rgba(128, 128, 128, 0.2))",
  borderRadius: "8px",
  padding: "10px 12px",
};

const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "13px",
};

const thStyle: CSSProperties = {
  textAlign: "left",
  padding: "8px 10px",
  borderBottom: "1px solid var(--bui-border, rgba(128, 128, 128, 0.25))",
  fontWeight: 600,
  fontSize: "12px",
  opacity: 0.8,
};

const tdStyle: CSSProperties = {
  padding: "8px 10px",
  borderBottom: "1px solid var(--bui-border, rgba(128, 128, 128, 0.14))",
  verticalAlign: "middle",
};

const linkStyle: CSSProperties = {
  color: "inherit",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
  fontWeight: 500,
};

/**
 * Backstage Catalog Entity overview card displaying Paymos project metadata,
 * Sandbox/Live environment status, unified asset balances (`USDT`, `USDC`, `USD1`, `DAI`, `XAUT`),
 * and recent project invoices through the Backstage backend plugin/proxy.
 */
export function EntityPaymosOverviewCard({
  entity,
  client,
  invoiceLimit,
  title = "Paymos Payments",
  className,
}: EntityPaymosOverviewCardProps) {
  const config = tryGetPaymosEntityConfig(entity);
  const limit = clampInvoiceLimit(invoiceLimit);
  const [refreshTick, setRefreshTick] = useState(0);
  const [state, setState] = useState<OverviewState>({
    loading: config !== null,
    balances: [],
    balancesNotice: null,
    invoices: [],
    error: null,
  });

  const handleRefresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  const projectId = config?.projectId ?? null;

  useEffect(() => {
    if (!projectId) {
      setState({
        loading: false,
        balances: [],
        balancesNotice: null,
        invoices: [],
        error: null,
      });
      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    setState({
      loading: true,
      balances: [],
      balancesNotice: null,
      invoices: [],
      error: null,
    });

    void (async () => {
      const [balancesResult, invoicesResult] = await Promise.allSettled([
        client.getBalances({ signal: controller.signal }),
        client.listInvoices({ project_id: projectId, limit }, { signal: controller.signal }),
      ]);

      if (!active || controller.signal.aborted) {
        return;
      }

      let balances: readonly PaymosBalance[] = [];
      let balancesNotice: string | null = null;
      let balanceFatalError: string | null = null;

      if (balancesResult.status === "fulfilled") {
        balances = mergeUnifiedBalances(balancesResult.value);
      } else {
        const err = balancesResult.reason;
        if (err instanceof PaymosApiError && err.status === 403) {
          balancesNotice =
            "Unified asset balances require a Payout (rk_) key on the Backstage backend.";
        } else {
          balanceFatalError = formatClientError(err);
        }
      }

      if (invoicesResult.status === "fulfilled") {
        setState({
          loading: false,
          balances,
          balancesNotice:
            balancesNotice ??
            (balanceFatalError ? `Balances unavailable: ${balanceFatalError}` : null),
          invoices: invoicesResult.value.items,
          error: null,
        });
        return;
      }

      const invoiceError = formatClientError(invoicesResult.reason);
      setState({
        loading: false,
        balances,
        balancesNotice,
        invoices: [],
        error: invoiceError,
      });
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [client, limit, projectId, refreshTick]);

  if (!config) {
    return (
      <section
        aria-label={title}
        data-testid="paymos-overview-card"
        className={className}
        style={cardStyle}
      >
        <h2 style={{ margin: "0 0 8px", fontSize: "16px", fontWeight: 600 }}>{title}</h2>
        <p role="alert" style={{ margin: 0, fontSize: "13px" }}>
          Missing or invalid Paymos annotations. Add{" "}
          <code>{PAYMOS_PROJECT_ID_ANNOTATION}: prj_...</code> (and optionally{" "}
          <code>{PAYMOS_ENVIRONMENT_ANNOTATION}: live | sandbox</code>) to{" "}
          <code>catalog-info.yaml</code>.
        </p>
      </section>
    );
  }

  const dashboardProjectUrl = buildPaymosDashboardProjectUrl(config.projectId);
  const isSandbox = config.environment === "sandbox";
  const mismatchedInvoices = state.invoices.filter((inv) => inv.is_test !== isSandbox);
  const hasSafeCheckoutLinks = state.invoices.some(
    (inv) => resolveSafePaymosExternalUrl(inv.payment_url) !== null,
  );

  const envBadgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "9999px",
    fontSize: "11px",
    fontWeight: 700,
    letterSpacing: "0.03em",
    textTransform: "uppercase",
    backgroundColor: isSandbox ? "rgba(245, 158, 11, 0.16)" : "rgba(16, 185, 129, 0.16)",
    color: isSandbox ? "#b45309" : "#047857",
  };

  return (
    <section
      aria-label={title}
      aria-busy={state.loading}
      data-testid="paymos-overview-card"
      className={className}
      style={cardStyle}
    >
      <header style={headerStyle}>
        <div>
          <h2 style={{ margin: "0 0 6px", fontSize: "16px", fontWeight: 600 }}>{title}</h2>
          <div style={metaRowStyle}>
            <code data-testid="paymos-project-id" style={projectCodeStyle}>
              {config.projectId}
            </code>
            <span
              data-testid="paymos-environment-badge"
              data-environment={config.environment}
              style={envBadgeStyle}
            >
              {isSandbox ? "Sandbox" : "Live"}
            </span>
          </div>
        </div>

        <div style={metaRowStyle}>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={state.loading}
            data-testid="paymos-refresh-button"
            style={{
              padding: "5px 10px",
              borderRadius: "6px",
              border: "1px solid var(--bui-border, rgba(128, 128, 128, 0.35))",
              background: "transparent",
              color: "inherit",
              fontSize: "12px",
              fontWeight: 600,
              cursor: state.loading ? "not-allowed" : "pointer",
            }}
          >
            {state.loading ? "Refreshing…" : "Refresh"}
          </button>
          <a
            href={dashboardProjectUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="paymos-dashboard-link"
            style={{ ...linkStyle, fontSize: "12px" }}
          >
            Open in Paymos Dashboard
          </a>
        </div>
      </header>

      {state.loading && state.invoices.length === 0 && state.balances.length === 0 ? (
        <div role="status" data-testid="paymos-loading" style={{ padding: "12px 0", fontSize: "13px" }}>
          Loading Paymos balances and invoices…
        </div>
      ) : null}

      {state.error ? (
        <div
          role="alert"
          data-testid="paymos-error"
          style={{
            padding: "12px",
            borderRadius: "8px",
            backgroundColor: "rgba(239, 68, 68, 0.1)",
            color: "#b91c1c",
            fontSize: "13px",
            marginBottom: "12px",
          }}
        >
          <span>{state.error}</span>
        </div>
      ) : null}

      {!state.loading && !state.error && mismatchedInvoices.length > 0 ? (
        <div
          role="alert"
          data-testid="paymos-environment-mismatch"
          style={{
            padding: "10px 12px",
            borderRadius: "8px",
            backgroundColor: "rgba(245, 158, 11, 0.14)",
            color: "#92400e",
            fontSize: "13px",
            marginBottom: "12px",
          }}
        >
          Environment mismatch: entity annotation declares{" "}
          <code>{PAYMOS_ENVIRONMENT_ANNOTATION}: {config.environment}</code>, but returned invoice
          records originate from {isSandbox ? "live" : "sandbox"} credentials on the Backstage
          backend.
        </div>
      ) : null}

      {!state.loading && !state.error ? (
        <>
          <h3 style={sectionHeadingStyle}>Unified Asset Balances</h3>
          {state.balancesNotice ? (
            <p
              data-testid="paymos-balances-notice"
              style={{ margin: "0 0 14px", fontSize: "13px", opacity: 0.85 }}
            >
              {state.balancesNotice}
            </p>
          ) : (
            <div data-testid="paymos-balances-grid" style={balanceGridStyle}>
              {state.balances.map((balance) => {
                const categoryLabel = getAssetCategoryLabel(balance.currency);
                return (
                  <div
                    key={balance.currency}
                    data-testid={`paymos-balance-${balance.currency}`}
                    style={balanceTileStyle}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        marginBottom: "4px",
                      }}
                    >
                      <strong style={{ fontSize: "12px" }}>{balance.currency}</strong>
                      <span style={{ fontSize: "10px", opacity: 0.72 }}>{categoryLabel}</span>
                    </div>
                    <div
                      style={{
                        fontFamily:
                          "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                        fontSize: "15px",
                        fontWeight: 600,
                      }}
                    >
                      {balance.available}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <h3 style={sectionHeadingStyle}>Recent Invoices</h3>
          {state.invoices.length === 0 ? (
            <p data-testid="paymos-empty-invoices" style={{ margin: 0, fontSize: "13px", opacity: 0.8 }}>
              No invoices found for project <code>{config.projectId}</code>.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table data-testid="paymos-invoices-table" style={tableStyle}>
                <thead>
                  <tr>
                    <th scope="col" style={thStyle}>
                      Invoice
                    </th>
                    <th scope="col" style={thStyle}>
                      Order ID
                    </th>
                    <th scope="col" style={thStyle}>
                      Amount
                    </th>
                    <th scope="col" style={thStyle}>
                      Network
                    </th>
                    <th scope="col" style={thStyle}>
                      Status
                    </th>
                    <th scope="col" style={thStyle}>
                      Created
                    </th>
                    {hasSafeCheckoutLinks ? (
                      <th scope="col" style={thStyle}>
                        Checkout
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {state.invoices.map((invoice) => {
                    const dashboardUrl = buildPaymosDashboardInvoiceUrl(invoice.invoice_id);
                    const safeCheckoutUrl = resolveSafePaymosExternalUrl(invoice.payment_url);
                    return (
                      <tr key={invoice.invoice_id}>
                        <td style={tdStyle}>
                          {dashboardUrl ? (
                            <a
                              href={dashboardUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={linkStyle}
                            >
                              <code>{invoice.invoice_id}</code>
                            </a>
                          ) : (
                            <code>{invoice.invoice_id}</code>
                          )}
                        </td>
                        <td style={tdStyle}>{invoice.external_order_id || "—"}</td>
                        <td style={tdStyle}>
                          {invoice.amount} {invoice.currency}
                        </td>
                        <td style={tdStyle}>{invoice.network ?? "—"}</td>
                        <td style={tdStyle}>
                          <PaymosStatusBadge status={invoice.status} />
                        </td>
                        <td style={tdStyle}>{formatTimestamp(invoice.created_at)}</td>
                        {hasSafeCheckoutLinks ? (
                          <td style={tdStyle}>
                            {safeCheckoutUrl ? (
                              <a
                                href={safeCheckoutUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`paymos-checkout-link-${invoice.invoice_id}`}
                                style={linkStyle}
                              >
                                Checkout
                              </a>
                            ) : (
                              <span style={{ opacity: 0.6 }}>—</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

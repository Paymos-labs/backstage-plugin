// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EntityPaymosOverviewCard,
  PaymosApiError,
  PaymosStatusBadge,
  type PaymosApi,
  type PaymosBalance,
  type PaymosCatalogEntity,
  type PaymosInvoiceListPage,
} from "../src/index.js";

afterEach(() => {
  cleanup();
});

function createMockClient(overrides: Partial<PaymosApi> = {}): PaymosApi {
  return {
    getBalances: vi.fn(async (): Promise<PaymosBalance[]> => [
      { currency: "USDT", available: "2450.75" },
      { currency: "USDC", available: "900.00" },
      { currency: "XAUT", available: "1.250000" },
    ]),
    listInvoices: vi.fn(async (): Promise<PaymosInvoiceListPage> => ({
      items: [
        {
          invoice_id: "inv_74BPZFhr9qy9Uz2fbRkdJX",
          project_id: "prj_checkout_live",
          external_order_id: "order-42",
          status: "paid",
          is_final: true,
          is_test: false,
          amount: "120.00",
          currency: "USDT",
          network: "TRC20",
          payment_url: "https://checkout.paymos.io/i/inv_74BPZFhr9qy9Uz2fbRkdJX",
          created_at: 1700000000,
        },
        {
          invoice_id: "inv_unsafe_link",
          project_id: "prj_checkout_live",
          external_order_id: "order-43",
          status: "confirming",
          is_final: false,
          is_test: false,
          amount: "55.00",
          currency: "USDC",
          network: "BASE",
          payment_url: "javascript:alert(1)",
          created_at: 1700000100,
        },
      ],
      next_cursor: null,
    })),
    getInvoice: vi.fn(),
    listPaymentChannels: vi.fn(),
    ...overrides,
  };
}

const LIVE_ENTITY: PaymosCatalogEntity = {
  apiVersion: "backstage.io/v1alpha1",
  kind: "Component",
  metadata: {
    name: "payments-gateway",
    annotations: {
      "paymos.io/project-id": "prj_checkout_live",
      "paymos.io/environment": "live",
    },
  },
};

const SANDBOX_ENTITY: PaymosCatalogEntity = {
  apiVersion: "backstage.io/v1alpha1",
  kind: "Component",
  metadata: {
    name: "payments-sandbox",
    annotations: {
      "paymos.io/project-id": "prj_checkout_sbx",
      "paymos.io/environment": "sandbox",
    },
  },
};

describe("PaymosStatusBadge", () => {
  it("renders accessible status indicators for all canonical and wire statuses", () => {
    const cases: readonly [string, string, string][] = [
      ["paid", "paid", "Paid"],
      ["pending", "pending", "Pending"],
      ["awaiting_payment", "pending", "Pending"],
      ["awaiting_client", "pending", "Pending"],
      ["confirming", "confirming", "Confirming"],
      ["underpaid", "underpaid", "Underpaid"],
      ["underpaid_waiting", "underpaid", "Underpaid"],
      ["overpaid", "overpaid", "Overpaid"],
      ["paid_over", "overpaid", "Overpaid"],
      ["expired", "expired", "Expired"],
      ["cancelled", "cancelled", "Cancelled"],
    ];

    for (const [input, expectedKey, expectedLabel] of cases) {
      const { unmount } = render(<PaymosStatusBadge status={input} />);
      const badge = screen.getByTestId("paymos-status-badge");
      expect(badge.getAttribute("role")).toBe("status");
      expect(badge.getAttribute("data-status")).toBe(expectedKey);
      expect(badge.textContent).toBe(expectedLabel);
      unmount();
    }
  });

  it("handles Object.prototype keys and non-string runtime inputs safely without crashing (M7)", () => {
    for (const edgeInput of [
      "constructor",
      "toString",
      "__proto__",
      "valueOf",
      null as unknown as string,
      undefined as unknown as string,
      42 as unknown as string,
    ]) {
      const { unmount } = render(<PaymosStatusBadge status={edgeInput} />);
      const badge = screen.getByTestId("paymos-status-badge");
      expect(badge.getAttribute("role")).toBe("status");
      expect(badge.textContent?.length).toBeGreaterThan(0);
      unmount();
    }
  });
});

describe("EntityPaymosOverviewCard", () => {
  it("renders loading state, transitions to unified balances and invoices, distinguishes XAUT as Gold-backed, and pins external URLs", async () => {
    const client = createMockClient();
    render(<EntityPaymosOverviewCard entity={LIVE_ENTITY} client={client} />);

    expect(screen.getByTestId("paymos-loading")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId("paymos-invoices-table")).toBeTruthy();
    });

    expect(screen.getByTestId("paymos-project-id").textContent).toBe("prj_checkout_live");
    const envBadge = screen.getByTestId("paymos-environment-badge");
    expect(envBadge.textContent).toBe("Live");
    expect(envBadge.getAttribute("data-environment")).toBe("live");
    expect(screen.queryByTestId("paymos-environment-mismatch")).toBeNull();

    const dashboardLink = screen.getByTestId("paymos-dashboard-link");
    expect(dashboardLink.getAttribute("href")).toBe(
      "https://app.paymos.io/projects/prj_checkout_live",
    );
    expect(dashboardLink.getAttribute("rel")).toBe("noopener noreferrer");

    // 4 stablecoins + 1 gold-backed asset (XAUT never labeled stablecoin)
    expect(screen.getByTestId("paymos-balance-USDT").textContent).toContain("2450.75");
    expect(screen.getByTestId("paymos-balance-USDT").textContent).toContain("Stablecoin");
    expect(screen.getByTestId("paymos-balance-USDC").textContent).toContain("900.00");
    expect(screen.getByTestId("paymos-balance-USD1").textContent).toContain("0.00");
    expect(screen.getByTestId("paymos-balance-DAI").textContent).toContain("0.00");
    const xautTile = screen.getByTestId("paymos-balance-XAUT");
    expect(xautTile.textContent).toContain("1.250000");
    expect(xautTile.textContent).toContain("Gold-backed");
    expect(xautTile.textContent).not.toContain("Stablecoin");

    // Safe checkout link rendered for https://checkout.paymos.io, blocked for javascript: URL
    const safeCheckoutLink = screen.getByTestId("paymos-checkout-link-inv_74BPZFhr9qy9Uz2fbRkdJX");
    expect(safeCheckoutLink.getAttribute("href")).toBe(
      "https://checkout.paymos.io/i/inv_74BPZFhr9qy9Uz2fbRkdJX",
    );
    expect(safeCheckoutLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByTestId("paymos-checkout-link-inv_unsafe_link")).toBeNull();
  });

  it("omits Checkout column when live GET /v1/invoices omits payment_url and surfaces environment mismatch warnings (M5)", async () => {
    const client = createMockClient({
      listInvoices: vi.fn(async () => ({
        items: [
          {
            invoice_id: "inv_live_wire",
            project_id: "prj_checkout_sbx",
            external_order_id: "ord-live-wire",
            status: "paid",
            is_final: true,
            is_test: false, // Mismatches SANDBOX_ENTITY!
            amount: "25.00",
            currency: "USDT",
            network: "TRC20",
            created_at: 1700000000,
          },
        ],
        next_cursor: null,
      })),
    });

    render(<EntityPaymosOverviewCard entity={SANDBOX_ENTITY} client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId("paymos-invoices-table")).toBeTruthy();
    });

    const envBadge = screen.getByTestId("paymos-environment-badge");
    expect(envBadge.textContent).toBe("Sandbox");
    expect(envBadge.getAttribute("data-environment")).toBe("sandbox");
    expect(screen.getByTestId("paymos-dashboard-link").getAttribute("href")).toBe(
      "https://app.paymos.io/projects/prj_checkout_sbx",
    );

    // No permanently-dead Checkout column when no invoice carries a safe payment_url
    const table = screen.getByTestId("paymos-invoices-table");
    expect(table.textContent).not.toContain("Checkout");

    // Environment mismatch warning banner shown because entity says sandbox but invoice has is_test: false
    const mismatch = screen.getByTestId("paymos-environment-mismatch");
    expect(mismatch.getAttribute("role")).toBe("alert");
    expect(mismatch.textContent).toContain("Environment mismatch");
  });

  it("degrades gracefully when GET /v1/balances returns 403 payout_key_required", async () => {
    const client = createMockClient({
      getBalances: vi.fn(async () => {
        throw new PaymosApiError({
          status: 403,
          message: "Balances require a Payout (rk_) key.",
          problem: { code: "payout_key_required" },
        });
      }),
    });

    render(<EntityPaymosOverviewCard entity={LIVE_ENTITY} client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId("paymos-balances-notice")).toBeTruthy();
    });
    expect(screen.getByTestId("paymos-balances-notice").textContent).toContain("Payout (rk_) key");
    expect(screen.getByTestId("paymos-invoices-table")).toBeTruthy();
  });

  it("renders error alert and re-enables Refresh button on HTTP 408 timeout instead of freezing (H2)", async () => {
    const client = createMockClient({
      getBalances: vi.fn(async () => {
        throw new PaymosApiError({
          status: 408,
          message: "Paymos proxy request timed out after 15000ms.",
        });
      }),
      listInvoices: vi.fn(async () => {
        throw new PaymosApiError({
          status: 408,
          message: "Paymos proxy request timed out after 15000ms.",
        });
      }),
    });

    render(<EntityPaymosOverviewCard entity={LIVE_ENTITY} client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId("paymos-error")).toBeTruthy();
    });
    expect(screen.getByTestId("paymos-error").getAttribute("role")).toBe("alert");
    expect(screen.getByTestId("paymos-error").textContent).toContain("timed out");

    const refreshButton = screen.getByTestId("paymos-refresh-button") as HTMLButtonElement;
    expect(refreshButton.disabled).toBe(false);
    expect(screen.queryByTestId("paymos-loading")).toBeNull();
  });

  it("renders guidance when entity lacks valid paymos.io/project-id annotation", () => {
    const client = createMockClient();
    render(
      <EntityPaymosOverviewCard entity={{ metadata: { name: "unannotated" } }} client={client} />,
    );

    expect(screen.getByRole("alert").textContent).toContain("paymos.io/project-id");
    expect(client.getBalances).not.toHaveBeenCalled();
    expect(client.listInvoices).not.toHaveBeenCalled();
  });

  it("aborts in-flight requests on unmount", () => {
    let capturedSignal: AbortSignal | undefined;
    const client = createMockClient({
      getBalances: vi.fn(
        ({ signal } = {}) =>
          new Promise<PaymosBalance[]>(() => {
            capturedSignal = signal;
          }),
      ),
      listInvoices: vi.fn(() => new Promise<PaymosInvoiceListPage>(() => {})),
    });

    const { unmount } = render(<EntityPaymosOverviewCard entity={LIVE_ENTITY} client={client} />);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("clears previous entity data and aborts prior request when entity changes", async () => {
    const signals: AbortSignal[] = [];
    const client = createMockClient({
      getBalances: vi.fn(async ({ signal } = {}) => {
        if (signal) signals.push(signal);
        return [{ currency: "USDT", available: "10.00" }];
      }),
      listInvoices: vi.fn(async (params = {}) => ({
        items: [
          {
            invoice_id: `inv_for_${params.project_id}`,
            project_id: params.project_id ?? "prj_unknown",
            external_order_id: `ord_${params.project_id}`,
            status: "paid",
            is_final: true,
            is_test: params.project_id === "prj_checkout_sbx",
            amount: "10.00",
            currency: "USDT",
            created_at: 1700000000,
          },
        ],
        next_cursor: null,
      })),
    });

    const { rerender } = render(<EntityPaymosOverviewCard entity={LIVE_ENTITY} client={client} />);
    await waitFor(() => {
      expect(screen.getByText("inv_for_prj_checkout_live")).toBeTruthy();
    });

    rerender(<EntityPaymosOverviewCard entity={SANDBOX_ENTITY} client={client} />);
    expect(signals[0]?.aborted).toBe(true);

    await waitFor(() => {
      expect(screen.getByText("inv_for_prj_checkout_sbx")).toBeTruthy();
    });
    expect(screen.queryByText("inv_for_prj_checkout_live")).toBeNull();
  });
});

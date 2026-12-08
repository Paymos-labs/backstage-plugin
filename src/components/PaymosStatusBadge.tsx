import type { CSSProperties } from "react";
import type { PaymosBadgeStatus } from "../types.js";

export interface PaymosStatusBadgeProps {
  /** Paymos invoice or channel status (`paid`, `pending`, `confirming`, `underpaid`, `overpaid`, `expired`, `cancelled`, or raw API wire values like `awaiting_payment`, `paid_over`). */
  readonly status: PaymosBadgeStatus | string;
  readonly className?: string;
}

interface StatusVisual {
  readonly canonical: string;
  readonly label: string;
  readonly background: string;
  readonly color: string;
  readonly dotColor: string;
}

const STATUS_MAP = new Map<string, StatusVisual>([
  [
    "paid",
    {
      canonical: "paid",
      label: "Paid",
      background: "rgba(16, 185, 129, 0.14)",
      color: "#047857",
      dotColor: "#10b981",
    },
  ],
  [
    "overpaid",
    {
      canonical: "overpaid",
      label: "Overpaid",
      background: "rgba(13, 148, 136, 0.14)",
      color: "#0f766e",
      dotColor: "#14b8a6",
    },
  ],
  [
    "paid_over",
    {
      canonical: "overpaid",
      label: "Overpaid",
      background: "rgba(13, 148, 136, 0.14)",
      color: "#0f766e",
      dotColor: "#14b8a6",
    },
  ],
  [
    "pending",
    {
      canonical: "pending",
      label: "Pending",
      background: "rgba(245, 158, 11, 0.15)",
      color: "#b45309",
      dotColor: "#f59e0b",
    },
  ],
  [
    "awaiting_client",
    {
      canonical: "pending",
      label: "Pending",
      background: "rgba(245, 158, 11, 0.15)",
      color: "#b45309",
      dotColor: "#f59e0b",
    },
  ],
  [
    "awaiting_payment",
    {
      canonical: "pending",
      label: "Pending",
      background: "rgba(245, 158, 11, 0.15)",
      color: "#b45309",
      dotColor: "#f59e0b",
    },
  ],
  [
    "confirming",
    {
      canonical: "confirming",
      label: "Confirming",
      background: "rgba(59, 130, 246, 0.14)",
      color: "#1d4ed8",
      dotColor: "#3b82f6",
    },
  ],
  [
    "underpaid",
    {
      canonical: "underpaid",
      label: "Underpaid",
      background: "rgba(234, 88, 12, 0.15)",
      color: "#c2410c",
      dotColor: "#f97316",
    },
  ],
  [
    "underpaid_waiting",
    {
      canonical: "underpaid",
      label: "Underpaid",
      background: "rgba(234, 88, 12, 0.15)",
      color: "#c2410c",
      dotColor: "#f97316",
    },
  ],
  [
    "expired",
    {
      canonical: "expired",
      label: "Expired",
      background: "rgba(107, 114, 128, 0.15)",
      color: "#4b5563",
      dotColor: "#6b7280",
    },
  ],
  [
    "cancelled",
    {
      canonical: "cancelled",
      label: "Cancelled",
      background: "rgba(239, 68, 68, 0.14)",
      color: "#b91c1c",
      dotColor: "#ef4444",
    },
  ],
  [
    "active",
    {
      canonical: "active",
      label: "Active",
      background: "rgba(16, 185, 129, 0.14)",
      color: "#047857",
      dotColor: "#10b981",
    },
  ],
  [
    "blocked",
    {
      canonical: "blocked",
      label: "Blocked",
      background: "rgba(239, 68, 68, 0.14)",
      color: "#b91c1c",
      dotColor: "#ef4444",
    },
  ],
  [
    "provisioning",
    {
      canonical: "provisioning",
      label: "Provisioning",
      background: "rgba(59, 130, 246, 0.14)",
      color: "#1d4ed8",
      dotColor: "#3b82f6",
    },
  ],
]);

function resolveStatusVisual(rawStatus: unknown): StatusVisual {
  const normalized = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
  const known = STATUS_MAP.get(normalized);
  if (known) {
    return known;
  }
  const safeLabel =
    normalized
      .replace(/[^a-z0-9_-]/g, "")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase()) || "Unknown";

  return {
    canonical: normalized || "unknown",
    label: safeLabel,
    background: "rgba(107, 114, 128, 0.15)",
    color: "#4b5563",
    dotColor: "#6b7280",
  };
}

/**
 * Accessible status pill for Paymos invoices and payment channels.
 */
export function PaymosStatusBadge({ status, className }: PaymosStatusBadgeProps) {
  const visual = resolveStatusVisual(status);

  const badgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "2px 10px",
    borderRadius: "9999px",
    fontSize: "12px",
    fontWeight: 600,
    lineHeight: 1.5,
    letterSpacing: "0.01em",
    whiteSpace: "nowrap",
    backgroundColor: visual.background,
    color: visual.color,
  };

  const dotStyle: CSSProperties = {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    backgroundColor: visual.dotColor,
    flexShrink: 0,
  };

  return (
    <span
      role="status"
      aria-label={`Payment status: ${visual.label}`}
      data-testid="paymos-status-badge"
      data-status={visual.canonical}
      className={className}
      style={badgeStyle}
    >
      <span aria-hidden="true" style={dotStyle} />
      <span>{visual.label}</span>
    </span>
  );
}

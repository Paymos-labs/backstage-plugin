# Changelog

All notable changes to `@paymos/backstage-plugin` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.3] - 2027-01-01

- fix(plugins): enable npm OIDC trusted publishing across 28 npm packages [release:patch]
- ci(plugins): add npm OIDC publish workflows for 28 live npm packages

## [1.0.2] - 2027-01-01

- fix(plugins): add missing CIs, restore 4 PyPI auto-triggers, harden 21 lockfile-less JS/TS workflows

## [1.0.1] - 2026-12-09

### Changed

- Updated backend Express plugin and webhook README examples to use canonical Paymos RFC 9457 `type` URIs (`https://paymos.io/docs/errors/codes#<code>`), include machine-readable `code` members, and set `Content-Type: application/problem+json; charset=utf-8`.

## [1.0.0] - 2026-12-08

### Added

- Official Backstage catalog annotations (`paymos.io/project-id`, `paymos.io/environment`) with strict `prj_*` validation, `isPaymosAvailable`, and `getPaymosEntityConfig`.
- Proxy-only `PaymosApiClient` supporting `getBalances`, `listInvoices`, `getInvoice`, and `listPaymentChannels` with Backstage `fetchApi` + `discoveryApi`, `AbortSignal` cancellation, strict response validation, and sanitized `PaymosApiError`.
- React UI components: `EntityPaymosOverviewCard` (project ID, Live/Sandbox environment badge, unified balances for 4 stablecoins `USDT`/`USDC`/`USD1`/`DAI` and 1 gold-backed asset `XAUT`, recent invoices table, strictly pinned external links to `https://app.paymos.io` / `https://checkout.paymos.io`) and accessible `PaymosStatusBadge`.
- Zero-dependency Web Crypto server module (`@paymos/backstage-plugin/server`) providing `signPaymosRequest`, `createPaymosAuthHeaders`, `createSignedProxyHeaders`, and `verifyPaymosWebhook` verified against all Paymos canonical conformance vectors.

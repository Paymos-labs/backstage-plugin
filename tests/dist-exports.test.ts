import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PaymosApiError,
  PaymosConfigurationError as IndexConfigError,
  PaymosError as IndexPaymosError,
} from "../src/index.js";
import {
  PaymosConfigurationError as ServerConfigError,
  PaymosError as ServerPaymosError,
  createSignedProxyHeaders,
} from "../src/server.js";

const require = createRequire(import.meta.url);
const distDir = resolve(process.cwd(), "dist");

describe("Cross-entrypoint Error branding and built dist/ ESM + CJS contracts", () => {
  it("re-exports PaymosError and PaymosConfigurationError from server entrypoint and preserves subclass discrimination", async () => {
    expect(ServerPaymosError).toBe(IndexPaymosError);
    expect(ServerConfigError).toBe(IndexConfigError);

    class CustomUserError extends IndexPaymosError {}
    const customErr = new CustomUserError("custom");
    const cfgErr = new ServerConfigError("bad config");
    const apiErr = new PaymosApiError({ status: 403, message: "forbidden" });

    expect(cfgErr instanceof IndexConfigError).toBe(true);
    expect(cfgErr instanceof IndexPaymosError).toBe(true);
    expect(cfgErr instanceof PaymosApiError).toBe(false);
    expect(cfgErr instanceof CustomUserError).toBe(false);

    expect(apiErr instanceof PaymosApiError).toBe(true);
    expect(apiErr instanceof IndexPaymosError).toBe(true);
    expect(apiErr instanceof IndexConfigError).toBe(false);

    expect(customErr instanceof CustomUserError).toBe(true);
    expect(customErr instanceof IndexPaymosError).toBe(true);
    expect(customErr instanceof IndexConfigError).toBe(false);

    let thrown: unknown;
    try {
      await createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "GET",
        path: "/v1/sandbox/withdrawals",
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown instanceof ServerConfigError).toBe(true);
    expect(thrown instanceof ServerPaymosError).toBe(true);
  });

  it("satisfies instanceof PaymosConfigurationError and PaymosError across built dist/index.{js,cjs} and dist/server.{js,cjs}", async () => {
    const esmIndexPath = resolve(distDir, "index.js");
    const esmServerPath = resolve(distDir, "server.js");
    const cjsIndexPath = resolve(distDir, "index.cjs");
    const cjsServerPath = resolve(distDir, "server.cjs");

    expect(existsSync(esmIndexPath), "dist/index.js must be built before running dist tests").toBe(
      true,
    );
    expect(existsSync(esmServerPath)).toBe(true);
    expect(existsSync(cjsIndexPath)).toBe(true);
    expect(existsSync(cjsServerPath)).toBe(true);

    // Bundle isolation invariants
    const esmIndexSrc = readFileSync(esmIndexPath, "utf8");
    const esmServerSrc = readFileSync(esmServerPath, "utf8");
    expect(esmIndexSrc.includes("signPaymosRequest")).toBe(false);
    expect(esmIndexSrc.includes("subtle")).toBe(false);
    expect(esmServerSrc.includes("react")).toBe(false);

    const esmIndex = (await import(pathToFileURL(esmIndexPath).href)) as {
      PaymosError: typeof IndexPaymosError;
      PaymosConfigurationError: typeof IndexConfigError;
      PaymosApiError: typeof PaymosApiError;
    };
    const esmServer = (await import(pathToFileURL(esmServerPath).href)) as {
      PaymosError: typeof ServerPaymosError;
      PaymosConfigurationError: typeof ServerConfigError;
      createSignedProxyHeaders: typeof createSignedProxyHeaders;
    };
    const cjsIndex = require(cjsIndexPath) as {
      PaymosError: typeof IndexPaymosError;
      PaymosConfigurationError: typeof IndexConfigError;
      PaymosApiError: typeof PaymosApiError;
    };
    const cjsServer = require(cjsServerPath) as {
      PaymosError: typeof ServerPaymosError;
      PaymosConfigurationError: typeof ServerConfigError;
      createSignedProxyHeaders: typeof createSignedProxyHeaders;
    };

    // Error thrown by ESM dist/server.js must match constructors from ALL 4 built entrypoints
    let esmServerErr: unknown;
    try {
      await esmServer.createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "POST",
        path: "/v1/invoices",
      });
    } catch (error) {
      esmServerErr = error;
    }

    expect(esmServerErr instanceof esmServer.PaymosConfigurationError).toBe(true);
    expect(esmServerErr instanceof esmIndex.PaymosConfigurationError).toBe(true);
    expect(esmServerErr instanceof cjsServer.PaymosConfigurationError).toBe(true);
    expect(esmServerErr instanceof cjsIndex.PaymosConfigurationError).toBe(true);
    expect(esmServerErr instanceof esmServer.PaymosError).toBe(true);
    expect(esmServerErr instanceof esmIndex.PaymosError).toBe(true);
    expect(esmServerErr instanceof cjsServer.PaymosError).toBe(true);
    expect(esmServerErr instanceof cjsIndex.PaymosError).toBe(true);
    expect(esmServerErr instanceof esmIndex.PaymosApiError).toBe(false);
    expect(esmServerErr instanceof cjsIndex.PaymosApiError).toBe(false);

    // Error thrown by CJS dist/server.cjs must also match ESM & CJS index/server constructors
    let cjsServerErr: unknown;
    try {
      await cjsServer.createSignedProxyHeaders({
        apiKey: "pk_test_key",
        apiSecret: "sk_test_secret",
        timestamp: 1700000000,
        method: "GET",
        path: "/v1/sandbox/withdrawals",
      });
    } catch (error) {
      cjsServerErr = error;
    }

    expect(cjsServerErr instanceof cjsServer.PaymosConfigurationError).toBe(true);
    expect(cjsServerErr instanceof cjsIndex.PaymosConfigurationError).toBe(true);
    expect(cjsServerErr instanceof esmServer.PaymosConfigurationError).toBe(true);
    expect(cjsServerErr instanceof esmIndex.PaymosConfigurationError).toBe(true);
    expect(cjsServerErr instanceof esmIndex.PaymosError).toBe(true);
  });
});

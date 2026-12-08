import { describe, expect, it } from "vitest";
import {
  PAYMOS_ENVIRONMENT_ANNOTATION,
  PAYMOS_PROJECT_ID_ANNOTATION,
  PaymosAnnotationError,
  getPaymosEntityConfig,
  isPaymosAvailable,
  isValidPaymosEnvironment,
  isValidPaymosProjectId,
  tryGetPaymosEntityConfig,
} from "../src/index.js";

describe("Backstage Paymos catalog annotations", () => {
  it("exports canonical annotation keys and parses valid project IDs and environments", () => {
    expect(PAYMOS_PROJECT_ID_ANNOTATION).toBe("paymos.io/project-id");
    expect(PAYMOS_ENVIRONMENT_ANNOTATION).toBe("paymos.io/environment");

    const liveEntity = {
      apiVersion: "backstage.io/v1alpha1",
      kind: "Component",
      metadata: {
        name: "checkout-api",
        annotations: {
          "paymos.io/project-id": "prj_74BPZFhr9qy9Uz2fbRkdJX",
        },
      },
    };

    expect(isPaymosAvailable(liveEntity)).toBe(true);
    expect(getPaymosEntityConfig(liveEntity)).toEqual({
      projectId: "prj_74BPZFhr9qy9Uz2fbRkdJX",
      environment: "live",
      hasExplicitEnvironment: false,
    });

    const sandboxEntity = {
      apiVersion: "backstage.io/v1alpha1",
      kind: "Component",
      metadata: {
        name: "checkout-sandbox",
        annotations: {
          "paymos.io/project-id": "prj_sandbox_01-a",
          "paymos.io/environment": "sandbox",
        },
      },
    };

    expect(isPaymosAvailable(sandboxEntity)).toBe(true);
    expect(getPaymosEntityConfig(sandboxEntity)).toEqual({
      projectId: "prj_sandbox_01-a",
      environment: "sandbox",
      hasExplicitEnvironment: true,
    });

    expect(isValidPaymosEnvironment("live")).toBe(true);
    expect(isValidPaymosEnvironment("sandbox")).toBe(true);
    expect(isValidPaymosEnvironment("staging")).toBe(false);
  });

  it("handles missing entities and missing annotations safely", () => {
    expect(isPaymosAvailable(null)).toBe(false);
    expect(isPaymosAvailable(undefined)).toBe(false);
    expect(isPaymosAvailable({})).toBe(false);
    expect(isPaymosAvailable({ metadata: { name: "no-annotations" } })).toBe(false);
    expect(tryGetPaymosEntityConfig({ metadata: { annotations: {} } })).toBeNull();
    expect(() => getPaymosEntityConfig({ metadata: { annotations: {} } })).toThrow(
      PaymosAnnotationError,
    );
  });

  it("rejects invalid environments and path traversal or query injection in project-id", () => {
    const badProjectIds = [
      "",
      "   ",
      "prj_",
      "inv_12345",
      "12345",
      "prj_../admin",
      "prj_1/../../balances",
      "prj_1?limit=100",
      "prj_1#fragment",
      "prj_1%2fadmin",
      "prj_1 with space",
      "prj_1\r\nX-Injected: true",
      `prj_${"a".repeat(65)}`,
    ];

    for (const badId of badProjectIds) {
      expect(isValidPaymosProjectId(badId), `projectId "${badId}" must fail`).toBe(false);
      const entity = {
        metadata: {
          name: "bad-entity",
          annotations: {
            [PAYMOS_PROJECT_ID_ANNOTATION]: badId,
          },
        },
      };
      expect(isPaymosAvailable(entity)).toBe(false);
      expect(() => getPaymosEntityConfig(entity)).toThrow(PaymosAnnotationError);
    }

    for (const badEnv of ["staging", "production", "prod", "test", "LIVE", "sandbox\n"]) {
      const entity = {
        metadata: {
          name: "bad-env-entity",
          annotations: {
            [PAYMOS_PROJECT_ID_ANNOTATION]: "prj_valid_1",
            [PAYMOS_ENVIRONMENT_ANNOTATION]: badEnv,
          },
        },
      };
      expect(isPaymosAvailable(entity)).toBe(false);
      expect(() => getPaymosEntityConfig(entity)).toThrow(PaymosAnnotationError);
    }
  });
});

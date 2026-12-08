import { PaymosAnnotationError } from "./errors.js";
import type { PaymosCatalogEntity, PaymosEntityConfig, PaymosEnvironment } from "./types.js";

/** Backstage catalog entity annotation identifying a Paymos project (`prj_*`). */
export const PAYMOS_PROJECT_ID_ANNOTATION = "paymos.io/project-id";

/** Backstage catalog entity annotation selecting the Paymos environment (`live` or `sandbox`). */
export const PAYMOS_ENVIRONMENT_ANNOTATION = "paymos.io/environment";

const PROJECT_ID_RE = /^prj_[A-Za-z0-9_-]{1,64}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validates that a value matches Paymos's canonical project ID format (`prj_*`)
 * with zero path traversal, query/fragment injection, whitespace, or control characters.
 */
export function isValidPaymosProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_RE.test(value);
}

/**
 * Validates that a value is a supported Paymos Backstage environment (`"live"` or `"sandbox"`).
 */
export function isValidPaymosEnvironment(value: unknown): value is PaymosEnvironment {
  return value === "live" || value === "sandbox";
}

/**
 * Extracts and validates Paymos annotations from a Backstage catalog entity.
 * Throws `PaymosAnnotationError` when `paymos.io/project-id` is missing/invalid or
 * when `paymos.io/environment` is present with an unsupported value.
 */
export function getPaymosEntityConfig(
  entity: PaymosCatalogEntity | null | undefined,
): PaymosEntityConfig {
  const annotations = entity?.metadata?.annotations;
  const rawProjectId = annotations?.[PAYMOS_PROJECT_ID_ANNOTATION];

  if (typeof rawProjectId !== "string" || CONTROL_CHARS_RE.test(rawProjectId)) {
    throw new PaymosAnnotationError(
      `Missing or invalid ${PAYMOS_PROJECT_ID_ANNOTATION} annotation. Expected a Paymos project ID matching prj_*.`,
    );
  }

  const projectId = rawProjectId.trim();
  if (!isValidPaymosProjectId(projectId)) {
    throw new PaymosAnnotationError(
      `Invalid ${PAYMOS_PROJECT_ID_ANNOTATION} annotation. Expected a Paymos project ID matching prj_* without path or query characters.`,
    );
  }

  const rawEnvironment = annotations?.[PAYMOS_ENVIRONMENT_ANNOTATION];
  if (rawEnvironment === undefined) {
    return {
      projectId,
      environment: "live",
      hasExplicitEnvironment: false,
    };
  }

  if (typeof rawEnvironment !== "string" || CONTROL_CHARS_RE.test(rawEnvironment)) {
    throw new PaymosAnnotationError(
      `Invalid ${PAYMOS_ENVIRONMENT_ANNOTATION} annotation. Expected "live" or "sandbox".`,
    );
  }

  const trimmedEnv = rawEnvironment.trim();
  if (trimmedEnv === "") {
    return {
      projectId,
      environment: "live",
      hasExplicitEnvironment: false,
    };
  }

  if (!isValidPaymosEnvironment(trimmedEnv)) {
    throw new PaymosAnnotationError(
      `Invalid ${PAYMOS_ENVIRONMENT_ANNOTATION} annotation "${trimmedEnv}". Expected "live" or "sandbox".`,
    );
  }

  return {
    projectId,
    environment: trimmedEnv,
    hasExplicitEnvironment: true,
  };
}

/**
 * Non-throwing variant of `getPaymosEntityConfig`. Returns `null` if annotations are missing or invalid.
 */
export function tryGetPaymosEntityConfig(
  entity: PaymosCatalogEntity | null | undefined,
): PaymosEntityConfig | null {
  try {
    return getPaymosEntityConfig(entity);
  } catch {
    return null;
  }
}

/**
 * Backstage `EntitySwitch` predicate indicating whether an entity carries valid Paymos annotations.
 */
export function isPaymosAvailable(entity: PaymosCatalogEntity | null | undefined): boolean {
  return tryGetPaymosEntityConfig(entity) !== null;
}

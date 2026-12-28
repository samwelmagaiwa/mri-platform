/**
 * Which roles may use which part of the platform.
 *
 * The data is `access-matrix.json`, read by the web app (routes, menu, buttons and the read-only Role Permissions
 * screen), by the desktop client, and by the API's `AccessMatrixTest`, which fails when an endpoint's `@PreAuthorize`
 * rule and this table disagree. The API is what enforces access: this file only keeps the screens honest about it, so
 * changing it alone gives nobody anything.
 */
import matrix from './access-matrix.json';

export type Feature = keyof typeof matrix;

export const APP_ROLES = ['ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN', 'CLINICIAN'] as const;
export type AppRole = (typeof APP_ROLES)[number];

const ACCESS: Readonly<Record<Feature, readonly string[]>> = matrix;

export const FEATURE_KEYS = Object.keys(ACCESS) as Feature[];

/** The roles that may use a feature. */
export function rolesFor(feature: Feature): readonly string[] {
  return ACCESS[feature];
}

/** True when any of the user's roles may use the feature. A `ROLE_` prefix is ignored. */
export function hasAccess(userRoles: readonly string[] | undefined, feature: Feature): boolean {
  return (userRoles ?? []).some((role) => ACCESS[feature].includes(role.replace(/^ROLE_/, '')));
}

/**
 * The reviewed crosswalk themes — the closed vocabulary an authored policy rule
 * may cite.
 *
 * WHY A THEME AND NOT A CONTROL. A rule author picks a theme; the control
 * citation is then derived from the reviewed crosswalk. That way an authored
 * rule cannot invent a mapping to a national control it was never assessed
 * against — which is the kind of claim that reads as compliance evidence and
 * is not.
 *
 * WHY IT IS SHARED. Both sides validate `spec.theme` against this set: the
 * engine against the keys of its themes → NIST 800-53 hub, the Cloud against a
 * hand-copied list whose comment said "Mirrors the ENGINE's THEME_TO_NIST keys".
 * That was a third hand-synced pair nobody had written down — and its failure is
 * the quiet kind, since a theme accepted on one side and rejected on the other
 * means an org saves a rule the engine will refuse to emit.
 *
 * Sorted, because the validation error message lists them and an arbitrary
 * order makes a long message harder to scan. The hub MAPPING each theme resolves
 * to is deliberately NOT here: that is the engine's own crosswalk layer, and it
 * versions on its own cadence.
 */
export const CROSSWALK_THEMES = [
  "backup-resilience",
  "change-control",
  "container-hardening",
  "encryption-at-rest",
  "encryption-in-transit",
  "least-privilege",
  "logging-audit",
  "mfa-strong-auth",
  "network-segmentation",
  "patch-currency",
  "public-exposure",
  "resource-governance",
  "secrets-management",
] as const;

export type CrosswalkTheme = (typeof CROSSWALK_THEMES)[number];

const THEME_SET: ReadonlySet<string> = new Set(CROSSWALK_THEMES);

/** Whether `value` is one of the reviewed themes. A runtime check, because the
 *  value arrives from an authored spec rather than from code. */
export function isCrosswalkTheme(value: string): value is CrosswalkTheme {
  return THEME_SET.has(value);
}

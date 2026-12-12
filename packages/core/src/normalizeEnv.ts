import { log } from "./logger.ts";
import { registerScopedSecret } from "./redact.ts";
import { isSensitiveEnvEntry, isSensitiveEnvName } from "./secrets.ts";

/**
 * How a sanitised secret is announced to the host's masking layer.
 *
 * The action's version called `core.setSecret` from `@actions/core` directly.
 * That dependency does not belong in a shared package — a consumer running
 * outside GitHub Actions has no such sink. So masking is a parameter: the
 * default registers the value with this package's own sink-independent
 * redaction registry, and a GitHub Actions host passes a function that ALSO
 * calls `core.setSecret` (call both — they mask different sinks).
 *
 * The default is scope-aware (`registerScopedSecret`): inside a `withSecrets`
 * scope the value is masked until that scope ends, and outside one it is masked
 * for the life of the process, which is right for a one-shot run whose
 * `process.env` lives as long. A long-lived host that sanitises per-run values
 * wraps each run in `withSecrets` so none of them outlive it.
 */
type MaskSecret = (value: string) => void;

const defaultMask: MaskSecret = (value) => registerScopedSecret(value);

/**
 * Trim surrounding whitespace from a sensitive value and register it for log
 * masking. Trailing newlines from terminal-copy paste are a common footgun: the
 * value travels through CI logs and any tool that re-emits parts of it leaks the
 * unmasked tail. Trimming canonicalises the value so the mask matches exactly
 * what downstream tools will print.
 *
 * On GitHub Actions, delegate masking to `core.setSecret` (not raw
 * `console.log`) so the toolkit percent-encodes `\r`/`\n`; the runner V2 parser
 * decodes them and registers the full value plus every non-empty line as
 * separate masks. That keeps embedded-newline values (PEMs, kubeconfigs, JSON
 * blobs) safe even though they aren't currently used.
 *
 * Returns the trimmed value, or `null` when the input was whitespace-only —
 * callers must leave `process.env` untouched in that case so a misconfigured
 * value surfaces as a clear "missing key" downstream rather than silently
 * mutating to the empty string.
 */
export function sanitizeSecret(
  key: string,
  value: string,
  options?: { maskSecret?: MaskSecret },
): string | null {
  const maskSecret = options?.maskSecret ?? defaultMask;
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    log.warning(
      `» ${key} is whitespace-only — leaving env var unchanged. check your secret value.`,
    );
    return null;
  }
  if (trimmed !== value) {
    log.warning(
      `» stripped whitespace from ${key} (whitespace in secret values breaks GitHub Actions log masking)`,
    );
  }
  maskSecret(trimmed);
  return trimmed;
}

/**
 * Normalize the names of sensitive environment variables to uppercase.
 * This handles case-insensitive env var names (e.g., `anthropic_api_key` -> `ANTHROPIC_API_KEY`).
 * Other names are left as they are: `http_proxy`, `no_proxy` and `npm_config_*` are read in
 * lower case only by curl and npm, and `ImageOS` or `PSModulePath` keep matching the safe list.
 *
 * If there are conflicts (same key with different capitalizations but different values),
 * logs a warning and keeps the uppercase version.
 *
 * Also trims and masks sensitive values so accidental trailing whitespace
 * doesn't defeat log masking.
 */
export function normalizeEnv(options?: { maskSecret?: MaskSecret }): void {
  const upperKeys = new Map<string, string[]>();

  // group the sensitive keys by their uppercase form
  for (const key of Object.keys(process.env)) {
    const upper = key.toUpperCase();
    if (!isSensitiveEnvName(upper)) continue;
    const existing = upperKeys.get(upper) || [];
    existing.push(key);
    upperKeys.set(upper, existing);
  }

  // process each group
  for (const [upperKey, keys] of upperKeys) {
    if (keys.length === 1) {
      const key = keys[0]!;
      if (key !== upperKey) {
        // single key, just needs uppercasing
        process.env[upperKey] = process.env[key];
        delete process.env[key];
      }
      continue;
    }

    // multiple keys with different capitalizations
    const values = keys.map((k) => process.env[k]);
    const uniqueValues = new Set(values);

    if (uniqueValues.size > 1) {
      // conflict: different values for different capitalizations
      log.warning(
        `env var conflict: ${keys.join(", ")} have different values. using uppercase ${upperKey}.`,
      );
    }

    // prefer the uppercase version if it exists, otherwise use the first one
    const preferredKey = keys.find((k) => k === upperKey) || keys[0]!;
    const preferredValue = process.env[preferredKey];

    // delete all variants
    for (const key of keys) {
      delete process.env[key];
    }

    // set the uppercase version
    process.env[upperKey] = preferredValue;
  }

  // trim + mask sensitive values after case normalisation so each key is
  // visited exactly once with its final, canonical value
  for (const key of Object.keys(process.env)) {
    const value = process.env[key];
    if (typeof value !== "string" || value.length === 0) continue;
    if (!isSensitiveEnvEntry(key, value)) continue;
    const sanitized = sanitizeSecret(key, value, options);
    if (sanitized !== null) process.env[key] = sanitized;
  }
}

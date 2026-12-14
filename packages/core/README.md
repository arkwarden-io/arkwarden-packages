# @arkwarden/core

Small shared utilities for Node.js: an injectable logger, secret redaction, environment filtering, retry with backoff, time-string parsing and canonical content hashing.

## Install

```sh
npm install @arkwarden/core
```

Requires Node.js 24 or later. The package is ESM only and ships its own TypeScript declarations.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/core/retry`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/core/logger` | A logger facade that forwards to whichever logger the host installs. |
| `@arkwarden/core/redact` | Masking of registered secrets and well-known token shapes in text. |
| `@arkwarden/core/secrets` | Classification of sensitive environment variables and default-deny env filtering for child processes. |
| `@arkwarden/core/normalizeEnv` | Upper-cases sensitive environment variable names, trims their values and registers them for masking. |
| `@arkwarden/core/env` | Typed readers for environment variables and the GitHub Actions run context. |
| `@arkwarden/core/retry` | `retry` with linear backoff, `Retry-After` support and transient-error detection. |
| `@arkwarden/core/time` | Parsing of duration strings such as `10m` or `1h30m`. |
| `@arkwarden/core/timer` | Checkpoint timing and a timer for the gap between tool calls. |
| `@arkwarden/core/errors` | `errorMessage`, which turns any thrown value into a readable string. |
| `@arkwarden/core/errorCases` | Builds the thrown values used to test `errorMessage` implementations. |
| `@arkwarden/core/contentHash` | Canonical JSON serialisation and `sha256:` digests. |
| `@arkwarden/core/packageManager` | Reads a project's pinned package manager and provisions it through corepack. |
| `@arkwarden/core/planRedact` | Strips sensitive values out of a `terraform show -json` plan document. |
| `@arkwarden/core/version` | Reads the pinned version of a dev dependency from a manifest. |

## Usage

Install a logger and a token prefix once at start-up, then redact and retry:

```ts
import { setLogger } from "@arkwarden/core/logger";
import { redactSecrets, registerTokenPrefix } from "@arkwarden/core/redact";
import { isTransientServerError, retry } from "@arkwarden/core/retry";

setLogger({
  info: (...args) => console.error(...args),
  warning: (...args) => console.error(...args),
  error: (...args) => console.error(...args),
  success: (...args) => console.error(...args),
  debug: () => {},
});

registerTokenPrefix("acme_");
console.log(redactSecrets("token acme_1234567890abcdef")); // token acme_***

const page = await retry(
  async () => {
    const response = await fetch("https://example.com/status");
    if (!response.ok) {
      throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    }
    return response.text();
  },
  { maxAttempts: 4, delayMs: 500, shouldRetry: isTransientServerError, label: "status page" },
);
```

Hash a value independently of key order, and read a duration:

```ts
import { canonicalDigest } from "@arkwarden/core/contentHash";
import { errorMessage } from "@arkwarden/core/errors";
import { resolveTimeoutMs } from "@arkwarden/core/time";

const a = canonicalDigest({ name: "web", tags: ["a", "b"] });
const b = canonicalDigest({ tags: ["a", "b"], name: "web" });
console.log(a === b); // true

const timeoutMs = resolveTimeoutMs("1h30m"); // 5400000, or null if empty or invalid

try {
  JSON.parse("{");
} catch (error) {
  console.error(errorMessage(error));
}
```

## API reference

`logger`

- `setLogger(logger)` installs the logger every `@arkwarden` package writes to. Passing `undefined` restores the default.
- `log` is the facade with `info`, `warning`, `error`, `success` and `debug`. String arguments pass through `neutraliseRunnerCommands` first, so text from a checkout or a child process cannot start a CI runner command (`::add-mask::`) in the host's log.
- `neutraliseRunnerCommands(text)` puts a zero-width space inside anything a CI runner would read as a workflow command.
- `silentLogger` is the default: silent apart from warnings and errors on stderr.

`redact`

- `redactSecrets(text)` masks registered secrets and known token shapes.
- `registerSecret(value)` registers an exact secret value to mask for the life of the process. The registry keeps at most `MAX_REGISTERED_SECRETS` (1024) distinct literals (one per line of a multi-line value); a registration past that throws a `RangeError` and registers nothing, rather than silently dropping an older secret from masking.
- `withSecrets(values, fn)` masks exact secret values only while `fn` runs (awaited), then withdraws them. Use it in a long-lived host that mints a credential per run or tenant, so the registry does not grow without bound.
- `registerScopedSecret(value)` masks a value until the innermost open `withSecrets` scope ends, or for the life of the process when none is open. `sanitizeSecret` and `normalizeEnv` mask with it by default.
- `registerTokenPrefix(prefix)` registers a literal token prefix, such as `acme_`, to mask by shape.

`secrets`

- `isSensitiveEnvName(name)` and `isSensitiveEnvEntry(name, value)` classify an environment entry as secret-bearing.
- `hasCredentialInValue(value)` detects a URL carrying a password.
- `setEnvAllowlist(raw)` adds names to the set that may reach child processes.
- `filterEnv()` returns the process environment reduced to a safe set plus the allow-list.
- `resolveEnv(mode)` resolves an `EnvMode` (`"restricted"`, `"inherit"` or an object of extra variables) to an environment object.

`normalizeEnv`

- `normalizeEnv({ maskSecret? })` normalises sensitive variable names in `process.env`. Pass `maskSecret` to also announce values to the host's own masking, for example `core.setSecret` on GitHub Actions.
- `sanitizeSecret(key, value, options?)` trims one value and registers it; returns `null` for a blank value.

`env`

- `hasEnvVar(name)`, `readEnv(name)` and `readEnvDir(name)` read variables; `readEnv` trims, `readEnvDir` does not.
- `requireEnvDir(name, { context?, hint? })` returns a directory variable or throws a descriptive error.
- `githubContext()` returns the `GITHUB_*` run context, with every field optional.

`retry`

- `retry(fn, options?)` runs `fn` up to `maxAttempts` times (default 3), or follows an explicit `delaysMs` schedule.
- `isTransientServerError(error)` is true for HTTP 5xx statuses and network-class errors.
- `parseRetryAfter(value)` parses a `Retry-After` header value to milliseconds.
- `DEFAULT_RETRY_AFTER_CAP_MS` is the 20 second ceiling on a server-suggested delay.

`time`

- `parseTimeString(input)` and `isValidTimeString(input)` handle strings such as `30s`, `10m12s` and `1h30m`.
- `resolveTimeoutMs(input)` returns milliseconds, or `null` for an empty, invalid or disabled value.
- `TIMEOUT_DISABLED` is the string `"none"`.

`timer`

- `Timer` logs the time between named checkpoints at debug level.
- `ThinkingTimer` logs long gaps between a tool result and the next tool call.

`errors` and `errorCases`

- `errorMessage(value)` returns a non-empty message for any thrown value.
- `errorMessageOr(value, fallback)` does the same with your own fallback text.
- `buildErrorCase(input)` builds a thrown value from a described case, for tests.

`contentHash`

- `canonicalize(value)` returns the JSON string with every object's keys sorted.
- `canonicalDigest(value)` returns `sha256:` plus the hex digest of that string.
- `contentHash(bundle)` digests an object without its `content_hash` and `signature` fields.
- `withContentHash(body)` returns a copy of `body` with `content_hash` set.
- `MAX_CANONICAL_DEPTH` is the nesting limit (100).

`packageManager`

- `resolvePackageManagerSpec(cwd)` reads `devEngines.packageManager` or `packageManager` from `package.json`.
- `ensurePackageManager({ spec, binDir, run })` provisions that version through corepack and returns whether it is now on `PATH`.
- `packageManagerBinDir(tmpdir)` returns the directory to install the shim into.

`planRedact`

- `redactPlan(plan)` returns a copy of a parsed `terraform show -json` document with every sensitive value replaced by a marker (`REDACTED`, or `REDACTED_CHANGED` on an `after` value that differs from `before`). It keeps the shape, addresses, actions and non-sensitive values, and drops keys it does not know. It throws when the input is not a JSON object.
- `redactPlanJson(raw)` parses a plan document, redacts it and returns formatted JSON text. It throws when the text is not valid JSON, without echoing the document.

`version`

- `getDevDependencyVersion(manifest, name)` returns an exact pinned version and throws on a range or a missing entry.

## Notes

- The logger, the environment allow-list and the registered secrets are process-wide. One host per process is the intended shape.
- Without `setLogger`, nothing is written to stdout. This keeps the package safe inside programs that use stdout as a protocol channel.
- `redactSecrets` masks values it has been told about and token formats it recognises, including GitHub and Anthropic tokens, AWS access key ids and bearer headers. Register any other secret you hold with `registerSecret` or `registerTokenPrefix`.
- `filterEnv` is default-deny: only a fixed safe set and your allow-list pass. `resolveEnv("inherit")` passes everything except secret-bearing names.
- `canonicalize` sorts object keys, drops `undefined`, keeps `null`, preserves array order and serialises like `JSON.stringify`. It throws on cycles, on `BigInt` values and past 100 levels of nesting.
- `retry` adds up to 50 per cent random jitter to each delay. Without `shouldRetry` it retries HTTP 429, 502, 503 and 504 and common network errors, and rethrows the last error when attempts run out.
- `ensurePackageManager` never throws. It returns `false` when it could not pin the version, and the caller decides what to do.
- `ensurePackageManager` takes its subprocess runner as an argument. Pass `spawn` from `@arkwarden/sandbox`.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).

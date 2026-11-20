<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/core`

Shared utilities. Everything else in this workspace depends on it, which is why it moved first.

## What's here

| Module | Exports |
|---|---|
| `logger` | `setLogger`, `log`, `silentLogger` |
| `redact` | `redactSecrets`, `registerSecret`, `registerTokenPrefix`, `_resetRegisteredSecrets` |
| `secrets` | `isSensitiveEnvName`, `filterEnv`, `resolveEnv`, `setEnvAllowlist`, `EnvMode` |
| `normalizeEnv` | `normalizeEnv`, `sanitizeSecret` |
| `retry` | `retry`, `isTransientServerError`, `parseRetryAfter`, `DEFAULT_RETRY_AFTER_CAP_MS` |
| `time` | `parseTimeString`, `isValidTimeString`, `resolveTimeoutMs`, `TIMEOUT_DISABLED` |
| `timer` | `Timer`, `ThinkingTimer` |
| `env` | `hasEnvVar`, `readEnv`, `readEnvDir`, `requireEnvDir`, `githubContext` |
| `version` | `getDevDependencyVersion` |
| `packageManager` | `resolvePackageManagerSpec`, `ensurePackageManager`, `packageManagerBinDir` |
| `contentHash` | `canonicalize`, `canonicalDigest`, `contentHash`, `withContentHash` |

`contentHash` is the canonical serialisation a signed bundle's `content_hash` is taken over. It
had two independent implementations sitting on opposite sides of a signature — the Cloud signer
(`infraweaver-ui`) and the offline verifier (`infraweaver-mcp`) — each carrying a comment saying it
must match the other exactly, and drift there makes every genuine bundle fail to verify. It lives
in `core` rather than in `@infraweaver-io/attest` because it imports only `node:crypto`: behind the
signing package it dragged four `@sigstore/*` packages into a Cloud app that never runs a signing
ceremony. The module's own docblock carries the three canonicalisation rules and why each is
load-bearing; read it before changing a byte of the output.

`redactSecrets` and `secrets` are **correctness-critical**: secret redaction in logs and agent
output must not diverge between two products that both run LLM agents over customer repositories.
Treat a change here as a security change.

## The three seams that replaced a brand constant or a hard dependency

Extraction rule 4 — *brand constants become parameters* — plus the rule that a shared package
must not decide where a host's output goes.

**1. The logger is injected.** Modules log through `log`, a façade that forwards to whatever the
host installed. Install once, early:

```ts
import { setLogger } from "@infraweaver-io/core/logger";
import { log as actionLog } from "#app/utils/cli";

setLogger(actionLog);
```

Until then, output is silent apart from warnings and errors on **stderr**. That default is
deliberate: in a stdio MCP server stdout is the JSON-RPC channel, and a library that writes
there on its own initiative corrupts the framing.

**2. Token prefixes are registered, not hard-coded.** `redact` ships the third-party shapes every
consumer sees (`gh*_`, `github_pat_`, `sk-ant-`, `tmpx_`, AWS key ids, bearer headers). A product's
own minted-token prefix is its own:

```ts
import { registerTokenPrefix } from "@infraweaver-io/core/redact";
import { TOKEN_PREFIX } from "#app/brand";

registerTokenPrefix(TOKEN_PREFIX); // "iwvr_"
```

The prefix is regex-escaped, so it is always matched as a literal.

**3. Masking is injected, and the env-var name is an argument.** `normalizeEnv` no longer imports
`@actions/core`. A GitHub Actions host passes `core.setSecret` and gets both sinks masked; other
hosts get this package's own sink-independent registry by default. Likewise `requireEnvDir` takes
the env-var name and message hint rather than knowing `INFRAWEAVER_TEMP_DIR`:

```ts
import * as ghaCore from "@actions/core";
import { requireEnvDir } from "@infraweaver-io/core/env";
import { normalizeEnv } from "@infraweaver-io/core/normalizeEnv";

normalizeEnv({ maskSecret: (v) => ghaCore.setSecret(v) });

const tempDir = requireEnvDir("INFRAWEAVER_TEMP_DIR", {
  context: "checkout_pr",
  hint: "must run in infraweaver action context",
});
```

`ensurePackageManager` takes its subprocess runner the same way — pass `spawn` from
`@infraweaver-io/sandbox`. `core` cannot import `sandbox` (sandbox depends on core for its logger),
so the dependency is inverted rather than made circular.

## Not extracted, and why

| Module in `infraweaver-action` | Why it stays |
|---|---|
| `utils/install.ts` | Installs the product's own agent harnesses from npm tarballs and reads the branded temp dir. Provisioning for one product, not a shared primitive. |
| `utils/setup.ts` | Creates the branded temp dir and configures git identity from `BOT_LOGIN`/`BOT_EMAIL`; imports `ToolState` and the Octokit type. Domain-coupled on four axes. |
| `utils/log.ts` (the rich logger) | The GitHub Actions sink, `startGroup`/`box`/`table`, and the usage-summary formatter are presentation the host owns. What moved is the *seam*, not the implementation. |

The plan lists all three under `core`; the survey against the real source says otherwise, and §1's
domain-free rule decides it. `getDevDependencyVersion` DID move, but reads the caller's manifest as
an argument rather than importing its own.

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/core`.

- `canonicalize`, and so the content hash, serializes a `Date` or any value with `toJSON` as `JSON.stringify` does (a `Date` used to be `{}`), and throws past a depth limit. A hash stored from a value that held a `Date` does not recompute to the same string.
- `filterEnv` and `inheritEnv` withhold the runner command files (`GITHUB_ENV`, `GITHUB_OUTPUT`, ...) unless the user allow-list names them, and more names and values count as secret.
- Output that went straight to stdout or stderr (the Corepack and `packageManager` notes, `console.warn`) goes through the logger, so it is hidden unless debug is on.

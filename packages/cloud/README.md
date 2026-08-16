<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/cloud` — reserved

**Nothing is extracted here yet.** The package exists so the scope, publish workflow and
dependency direction are settled before the first module moves; it is `private: true` until then,
so an empty artefact cannot reach the registry.

## What lands here (extraction plan step 8)

| Source in `infraweaver-action` | Lines |
|---|---|
| `utils/cloudFetchCore.ts` | 121 |
| `utils/cloudClient.ts` | 51 |
| `utils/billingErrors.ts` | 196 |
| `utils/apiFetch.ts` · `utils/apiUrl.ts` | — |

## The cut line, already decided

**Transport, auth, retry/backoff and billing-error semantics move. Request and response PAYLOAD
TYPES stay per-product.** Two products post different reports to different endpoints; what they
share is how a request is authenticated, retried and given up on — not what is in it.

Note the overlap with `@infraweaver-io/core`: `retry` already moved, and this package's backoff is
expected to be a caller of it rather than a second implementation. Anything else would reintroduce
exactly the divergence the extraction exists to prevent.

`utils/cloudReport.ts` does **not** move: it is hand-synced with the Cloud UI's
`src/features/api/schemas.ts` as a wire contract between two specific repos, which is a
product-to-product agreement rather than shared machinery.

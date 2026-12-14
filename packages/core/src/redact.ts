/**
 * Sink-independent secret redaction for log output.
 *
 * GitHub Actions' `core.setSecret()` only masks on the `actions` log sink. Every
 * stdio MCP server logs to stderr (stdout is the JSON-RPC channel there) and
 * local dev prints to the console — neither is masked. So a stray `log.debug(env)`,
 * an error that stringifies a request, or any line that merely contains a bearer would
 * print it in cleartext on those sinks. This scrubs secret-shaped substrings from an
 * already-formatted log line BEFORE it reaches any sink, so redaction no longer depends
 * on which sink is active (it complements `core.setSecret`, it doesn't replace it).
 *
 * Two layers, applied in order:
 *  1. Registered literals — exact values handed to {@link registerSecret} (e.g. a
 *     minted service token). Caught even when their shape is unusual.
 *  2. Shape patterns — known token formats (`tmpx_`-prefixed service tokens, the GitHub
 *     `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_` family + fine-grained PATs, Anthropic
 *     keys, AWS access-key ids, `Bearer …` headers) plus any JSON property whose NAME
 *     names a credential — the sensitive-env patterns (so an `{"GITHUB_TOKEN":"…"}`
 *     env dump is masked by key even if the value shape is novel) unioned with the
 *     JSON-native spellings the env patterns structurally cannot match (`"token"`,
 *     `"apiKey"`, `"refresh"`). See {@link SENSITIVE_JSON_KEYS}.
 *
 * PRODUCT-SPECIFIC TOKEN PREFIXES ARE A PARAMETER, not a constant here: a host
 * whose API mints `xyz_`-prefixed tokens calls {@link registerTokenPrefix} once at
 * startup. The built-in list covers well-known provider shapes plus the `tmpx_` prefix.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { isSensitiveEnvName } from "./secrets.ts";

const REDACTED = "***";

/**
 * The most literals `registerSecret` keeps, so a host that registers per run cannot grow the
 * registry, or the per-line scan over it, without bound. Past it `registerSecret` THROWS and
 * registers nothing: dropping the oldest instead would silently stop masking the values
 * registered first, which are the process-lifetime ones (a signing key, the run token). A
 * one-shot process registers a handful; a host that needs more should scope them with
 * `withSecrets`, which has no cap because its values leave when the scope ends.
 */
export const MAX_REGISTERED_SECRETS = 1024;

// Literal secret values to scrub on sight — the sink-independent companion to
// core.setSecret, seeded by mint/auth code that already registers with @actions/core.
const registeredSecrets = new Set<string>();
// the literals each open `withSecrets` scope holds, so `registerScopedSecret` can add to it
const currentScope = new AsyncLocalStorage<string[]>();
// values held only while a `withSecrets` scope is open, with how many scopes hold each
const scopedSecrets = new Map<string, number>();
// the same values, longest first, rebuilt lazily after a registration
let orderedSecrets: string[] | null = null;

/** The strings to scrub for one secret value: the value itself, and each line of a multi-line one. */
function literalsOf(value: string): string[] {
  const out: string[] = [];
  if (value.length >= 8) out.push(value);
  // a multi-line secret (a PEM key, a kubeconfig) is logged a line at a time as often
  // as whole, and a line of it is just as live
  if (value.includes("\n")) {
    for (const line of value.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 8) out.push(trimmed);
    }
  }
  return out;
}

/**
 * Register a literal secret value for sink-independent log redaction. Safe to call with
 * any string; values under 8 chars are ignored so we never scrub a common substring.
 * Complements `core.setSecret` (call both) — this one also masks on stderr/local sinks.
 *
 * The registration lasts for the life of the process and cannot be withdrawn. At most
 * {@link MAX_REGISTERED_SECRETS} distinct literals are kept: a registration that would pass
 * it throws a `RangeError` and registers none of the value's literals (a multi-line value
 * adds one per line), so masking never fails without the caller hearing of it. A value
 * already registered adds nothing and never throws. A long-lived host that mints a
 * credential per run or per tenant should use `withSecrets` instead, so the registry does
 * not grow with every run and a later run does not consult an earlier one's secrets.
 */
export function registerSecret(value: string | undefined | null): void {
  if (typeof value !== "string") return;
  const fresh = new Set(literalsOf(value).filter((literal) => !registeredSecrets.has(literal)));
  if (registeredSecrets.size + fresh.size > MAX_REGISTERED_SECRETS) {
    throw new RangeError(
      `registerSecret: more than ${MAX_REGISTERED_SECRETS} secret literals are registered, so this value could not be masked. Register per-run values with withSecrets instead.`,
    );
  }
  for (const literal of fresh) registeredSecrets.add(literal);
  orderedSecrets = null;
}

/** Hold `literals` in the scoped registry, one more time each. */
function holdScoped(literals: readonly string[]): void {
  for (const literal of literals) scopedSecrets.set(literal, (scopedSecrets.get(literal) ?? 0) + 1);
  orderedSecrets = null;
}

/**
 * Register a secret for as long as the innermost open `withSecrets` scope lasts, or for the
 * life of the process (as `registerSecret`) when no scope is open. This is what a value
 * that is only known inside a scope (sanitised from a per-run env, minted mid-run) should
 * be masked with, so a long-lived host that wraps each run in `withSecrets` keeps none of
 * them afterwards.
 */
export function registerScopedSecret(value: string | undefined | null): void {
  const scope = currentScope.getStore();
  if (!scope) {
    registerSecret(value);
    return;
  }
  if (typeof value !== "string") return;
  const literals = literalsOf(value);
  holdScoped(literals);
  scope.push(...literals);
}

/**
 * Mask `values` for the duration of `fn` (awaited, if it returns a promise) and withdraw
 * them afterwards, even when `fn` throws. A value also registered with `registerSecret`,
 * or held by an overlapping scope, stays masked until that registration ends. Values that
 * code inside `fn` registers with `registerScopedSecret` are withdrawn with this scope.
 */
export async function withSecrets<T>(
  values: readonly (string | undefined | null)[],
  fn: () => T | Promise<T>,
): Promise<T> {
  const held = values.flatMap((value) => (typeof value === "string" ? literalsOf(value) : []));
  holdScoped(held);
  try {
    return await currentScope.run(held, fn);
  } finally {
    for (const literal of held) {
      const left = (scopedSecrets.get(literal) ?? 1) - 1;
      if (left > 0) scopedSecrets.set(literal, left);
      else scopedSecrets.delete(literal);
    }
    orderedSecrets = null;
  }
}

/** Test-only: clear the literal registry between cases. Does NOT clear token
 *  prefixes — those are installed once at startup, not per-operation. */
export function _resetRegisteredSecrets(): void {
  registeredSecrets.clear();
  scopedSecrets.clear();
  orderedSecrets = null;
}

// Token-shaped secrets: a recognizable scheme prefix (kept, so the line still reads)
// followed by secret material (masked). The trailing class spans the base64url/JWT
// alphabet so dotted `tmpx_` tokens are consumed whole. Anthropic `sk-ant-` is
// included; the generic OpenAI `sk-` is deliberately NOT (too collision-prone with
// ordinary `sk-…` slugs).
//
// This is a regex ALTERNATION FRAGMENT, not a list of literals — `gh[pousr]_` is a
// character class. Host-registered prefixes are escaped before being appended.
//
// The third-party shapes beyond the first four are the providers a consumer's models
// and tools are likely to hold a key for: OpenAI project and service-account keys
// (`sk-proj-`, `sk-svcacct-`, `sk-admin-`), Google API keys (`AIza`), Slack (`xox?-`) and
// GitLab (`glpat-`) tokens. The bare OpenAI `sk-` stays out, as above.
const BUILTIN_TOKEN_SCHEMES =
  "tmpx_|gh[pousr]_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|sk-admin-|AIza|xox[abeprs]-|glpat-|ya29\\.|[sr]k_live_|[sr]k_test_";

const registeredPrefixes = new Set<string>();
let tokenShapes: RegExp | null = null;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Register a product's own token prefix (e.g. `"akw_"`) so tokens it mints are
 * masked by shape as well as by literal value. Idempotent; call once at startup.
 * The prefix is escaped, so it is treated as a literal string, never a pattern.
 */
export function registerTokenPrefix(prefix: string): void {
  if (!prefix) return;
  if (registeredPrefixes.has(prefix)) return;
  registeredPrefixes.add(prefix);
  tokenShapes = null; // rebuilt lazily on next use
}

function tokenShapesPattern(): RegExp {
  if (!tokenShapes) {
    const schemes = [...[...registeredPrefixes].map(escapeRegExp), BUILTIN_TOKEN_SCHEMES].join("|");
    tokenShapes = new RegExp(`\\b(${schemes})[A-Za-z0-9._-]{12,}`, "g");
  }
  // `g` regexes are stateful via lastIndex; String.replace resets it, but a
  // cached instance shared across calls is only safe because every use below
  // goes through `replace`. Kept explicit so a future `.test()` doesn't
  // silently inherit a stale lastIndex.
  tokenShapes.lastIndex = 0;
  return tokenShapes;
}

// AWS access-key id (AKIA/ASIA + 16 upper-alnum) — a distinctive fixed shape.
const AWS_ACCESS_KEY = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;

// `Authorization: Bearer <token>` / bare `bearer <token>` — mask the credential, keep
// the scheme word. Catches JWTs and any bearer that the prefix patterns don't.
// The class is RFC 6750's b64token: standard base64 (`+`, `/`, trailing `=`) as well as the
// URL-safe alphabet, so a bearer that is plain base64 is not cut short at the first `+`.
const BEARER = /\b(bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi;

// `Authorization: Basic <base64>` — the form actions/checkout writes into git config. Keyed
// on the header name, because "basic" alone is an ordinary word.
const BASIC_AUTH =
  /(\bauthorization\s*[:=]\s*["']?(?:basic|token|apikey|api-key|digest|negotiate)\s+)[A-Za-z0-9+/_.~-]{8,}=*/gi;

// `scheme://user:password@host` — the password in a URL's userinfo, whatever the scheme.
// The scheme and user runs are bounded (they are names, and this starts at every word), and
// the password run is a single class that excludes `/`, so it ends at the next path
// separator: it is as long as the password is, and a start costs only that run.
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@/'"]{1,256}:)[^\s/'"]+(@)/gi;

// `scheme://TOKEN@host`: a userinfo with no password at all, which is how an Azure DevOps or
// other PAT is written into a clone URL. Only a long run of token characters with a digit in
// it counts, so a user name (`git`, `deploy-bot`) stays readable.
const URL_USERINFO_TOKEN = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/)([A-Za-z0-9_-]{20,})(@)/gi;

// npm access tokens: `npm_` and 36 alphanumerics. Its own pattern, not a scheme, because lifecycle
// variable names (`npm_config_registry`, `npm_package_version`) share the prefix and must stay readable.
const NPM_TOKEN = /\bnpm_[A-Za-z0-9]{36}\b/g;

// Slack incoming-webhook URLs: the path IS the credential.
const SLACK_WEBHOOK =
  /(\bhooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9/_-]{8,}/gi;

// `password=…`, `token: …`, `client_secret=…`: a credential word followed by `=` or `:` and a
// value. The separator must follow the word (optionally past a closing quote of the key, so
// `"password": "x"` and `{ password: 'x' }` are covered), so `max_tokens: 4096` and
// `author: x` stay readable, and the match starts AT the word, so a key name of any length is
// covered (whatever precedes the word is not secret and stays).
//
// Only the START of a pair is a pattern; the value is read by hand in {@link maskKeyValues}.
// A pattern for the value needed a look-ahead to leave an already-masked value alone, and
// that look-ahead rescanned up to 4096 characters from every start (11 s for 4 MB of
// `token=token=…***`). Reading the value directly touches each character once.
const KEY_START =
  /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|(?<=[?&;])sig)(?:\\*["'`])?\s{0,8}[=:]\s{0,8}/gi;

// A value that already carries a mask is left alone, which keeps the scheme-preserving masks
// above (`token=akw_***`, `sk-ant-***`, `AIza***`, `token:***@host`) and makes the whole pass
// idempotent. The prefix of such a mask ends at a separator (or is Google's `AIza`), so a
// secret that merely ends in `***` (`Zq9xK2mP7wL***`) is not mistaken for one.
const ALREADY_MASKED = /^(?:[\w.-]{0,31}[_-]|AIza)?\*\*\*(?:@|$)/;
// characters that end an unquoted value
const BARE_STOP = /[\s"'`&]/;

/**
 * Mask the value after every credential word. Three shapes of value:
 *  - quoted (`'x y'`, `"x"`, `\`x\``, or the same behind escaping backslashes, as in JSON that
 *    was itself stringified): runs to the closing quote, and to the end of the line when
 *    there is none, so a cut-off line fails closed. A doubled quote inside the value
 *    (`'it''s'`, SQL's escape) belongs to it;
 *  - unquoted: runs to whitespace, a quote or `&`; a `,` or `;` ends it only when what
 *    follows is a delimiter too, so `password=ab,cdefghij` is one value;
 *  - anything else (nothing after the separator) has no value to mask.
 * A match always consumes its value, so each character is read once and the pass is linear.
 */
function maskKeyValues(text: string): string {
  let out = "";
  let pos = 0;
  KEY_START.lastIndex = 0;
  for (let m = KEY_START.exec(text); m; m = KEY_START.exec(text)) {
    const start = m.index + m[0].length;
    let q = start;
    while (text[q] === "\\") q++;
    const quote = text[q];
    let replacement: string | null = null;
    let end: number;
    if (quote === '"' || quote === "'" || quote === "`") {
      // behind a run of `k` backslashes the quotes are themselves escaped (stringified JSON):
      // the value then ends at a quote that has at least `k` backslashes right before it
      const k = q - start;
      const bodyStart = q + 1;
      let i = bodyStart;
      let bodyEnd = -1; // set when the closing quote is found
      let run = 0; // backslashes seen immediately before i (escaped mode), so nothing is rescanned
      while (i < text.length) {
        const c = text[i]!;
        if (c === "\n" || c === "\r") break;
        if (k > 0) {
          if (c === "\\") run++;
          else {
            if (c === quote && run >= k) {
              bodyEnd = i - k;
              break;
            }
            run = 0;
          }
          i++;
        } else if (c === quote) {
          if (i > bodyStart && text[i + 1] === quote) {
            i += 2; // a doubled quote is part of the value
            continue;
          }
          bodyEnd = i;
          break;
        } else {
          // a backslash takes the next character with it (not a line end)
          i += c === "\\" && i + 1 < text.length && text[i + 1] !== "\n" ? 2 : 1;
        }
      }
      const closed = bodyEnd >= 0;
      if (!closed) bodyEnd = i;
      const inner = text.slice(bodyStart, bodyEnd);
      end = closed ? i + 1 : i;
      if (inner.length > 0 && !ALREADY_MASKED.test(inner)) {
        replacement =
          text.slice(start, bodyStart) + REDACTED + (closed ? text.slice(bodyEnd, end) : "");
      }
    } else {
      let i = start;
      while (i < text.length) {
        const c = text[i]!;
        if (BARE_STOP.test(c)) break;
        if (c === "," || c === ";") {
          const next = text[i + 1];
          if (next === undefined || next === "," || next === ";" || BARE_STOP.test(next)) break;
        }
        i++;
      }
      end = i;
      if (end - start >= 3 && !ALREADY_MASKED.test(text.slice(start, end))) replacement = REDACTED;
    }
    if (replacement !== null) {
      out += text.slice(pos, start) + replacement;
      pos = end;
    }
    KEY_START.lastIndex = Math.max(end, start);
  }
  return pos === 0 ? text : out + text.slice(pos);
}

const BASE64URL = /[A-Za-z0-9_-]/;

/** End index of the run of base64url characters that starts at `from`. */
function skipBase64Url(text: string, from: number): number {
  let i = from;
  while (i < text.length && BASE64URL.test(text[i]!)) i++;
  return i;
}

/**
 * Mask bare JWTs: `eyJ` + header, `.`, payload, `.`, signature, each base64url, header and
 * payload at least 8 characters. Scanned by hand rather than with one regex because the
 * runs are unbounded (a token of any length is masked whole, signature included) and a
 * regex would rescan a long run from every `eyJ` inside it. When a candidate fails, the
 * scan resumes at the end of the run it failed on: a later start inside that run ends at the
 * same character and fails the same way, so the whole pass is linear.
 */
function maskJwts(text: string): string {
  if (!text.includes("eyJ")) return text;
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const i = text.indexOf("eyJ", from);
    if (i < 0) break;
    // the `\b` the regex form had: not in the middle of a longer word
    // (an underscore does not count: `x_eyJ…` is a prefixed token, and the secret is still there)
    if (i > 0 && /[A-Za-z0-9]/.test(text[i - 1]!)) {
      from = i + 1;
      continue;
    }
    const headerEnd = skipBase64Url(text, i + 3);
    if (headerEnd - (i + 3) < 8 || text[headerEnd] !== ".") {
      from = headerEnd;
      continue;
    }
    const payloadEnd = skipBase64Url(text, headerEnd + 1);
    if (payloadEnd - (headerEnd + 1) < 8 || text[payloadEnd] !== ".") {
      from = payloadEnd;
      continue;
    }
    const end = skipBase64Url(text, payloadEnd + 1);
    out += text.slice(pos, i) + REDACTED;
    pos = end;
    from = end;
  }
  return out + text.slice(pos);
}

// The marker word, found with indexOf; the dashes around it are read by the sticky patterns
// and by stepping back. Beyond the plain `PRIVATE KEY` forms this takes `PGP PRIVATE KEY BLOCK`
// and the four-dash, spaced `---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----` of RFC 4716.
const PEM_BEGIN = "BEGIN ";
const PEM_END = "END ";
const PEM_HEADER = /BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?(?: ?-{4,5})/y;
const PEM_FOOTER = /END [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?(?: ?-{4,5})/y;

/** Index of the first dash of the `-----` (or `---- `) run that opens the marker at `at`. */
function markerStart(text: string, at: number): number {
  let i = at;
  if (text[i - 1] === " ") i--;
  while (text[i - 1] === "-" && at - i < 6) i--;
  return i;
}

/**
 * Mask PEM private key blocks, however long: from the BEGIN line to the matching END line, or
 * to the end of the text when no END ever arrives (a line cut off by the sink), which fails
 * closed. Found with `indexOf`, so there is no size cap to fall under and no pattern to
 * rescan the body, and a block with no END is masked in one step, so many BEGIN markers
 * cannot each scan to the end.
 */
function maskPrivateKeys(text: string): string {
  if (!text.includes(PEM_BEGIN)) return text;
  let out = "";
  let pos = 0;
  let from = 0;
  for (;;) {
    const begin = text.indexOf(PEM_BEGIN, from);
    if (begin < 0) break;
    PEM_HEADER.lastIndex = begin;
    if (!PEM_HEADER.test(text)) {
      from = begin + PEM_BEGIN.length; // a certificate or other block, not a private key
      continue;
    }
    let end = -1;
    for (let at = PEM_HEADER.lastIndex; ; ) {
      const footer = text.indexOf(PEM_END, at);
      if (footer < 0) break;
      PEM_FOOTER.lastIndex = footer;
      if (PEM_FOOTER.test(text)) {
        end = PEM_FOOTER.lastIndex;
        break;
      }
      at = footer + PEM_END.length;
    }
    out += text.slice(pos, markerStart(text, begin)) + REDACTED;
    if (end < 0) return out;
    pos = end;
    from = end;
  }
  return out + text.slice(pos);
}

// A JSON string property `"NAME":"VALUE"`; VALUE is masked only when NAME is
// judged sensitive (see `isSensitiveJsonKey`). Tolerates escaped quotes inside
// the value.
// A hyphen is allowed in the name: `"x-api-key"` and `"proxy-authorization"` are ordinary
// header spellings, and `isSensitiveJsonKey` already strips hyphens when it compares. The name
// has no length cap: a name run cannot contain a quote, so the runs of different starts never
// overlap and the scan stays linear (a cap let `"<130 chars>password":"x"` through).
const JSON_STRING_PROP = /"([A-Za-z_][A-Za-z0-9_-]*)"\s*:\s*"(?:[^"\\]|\\.)*"/g;

// JSON property names that ARE the credential, in the spellings a JSON payload
// actually uses. `isSensitiveEnvName` alone is not enough here: it was written
// for SCREAMING_SNAKE env vars, so every one of its patterns needs a `_`
// separator. That left the ordinary JSON spellings — `"token"`, `"password"`,
// `"apiKey"`, `"accessToken"`, `"authorization"` — completely unmasked.
//
// The concrete leak this closes: OpenCode's `auth.json`, which this repo writes
// and reads (see the action's `codexHome.ts`), has the shape
// `{"openai":{"type":"oauth","refresh":"…","access":"…"}}`. Neither `refresh`
// nor `access` matched anything, so any log line that stringified that object —
// an error dump, a `log.debug` of the parsed file — printed a live OAuth
// refresh token in cleartext on stderr, the one sink `core.setSecret` cannot
// mask. Comparison is case-insensitive after stripping `_`/`-`, so `apiKey`,
// `api_key`, `API-KEY` and `APIKEY` all collapse to one entry.
const SENSITIVE_JSON_KEYS = new Set([
  "access",
  "accesskey",
  "accesskeyid",
  "accesstoken",
  "apikey",
  "auth",
  "authorization",
  "clientsecret",
  "cookie",
  "credential",
  "credentials",
  "idtoken",
  "key",
  "passphrase",
  "passwd",
  "password",
  "privatekey",
  "proxyauthorization",
  "pwd",
  "refresh",
  "refreshtoken",
  "secret",
  "secretkey",
  "sessiontoken",
  "signature",
  "token",
]);

/** Whether a JSON property name names a credential. Unions the env-var patterns
 *  (so `{"GITHUB_TOKEN":"…"}` still masks by key) with the JSON-native
 *  spellings above. */
function isSensitiveJsonKey(key: string): boolean {
  // a hyphenated header spelling (`x-api-key`) reads as the env var it mirrors
  if (isSensitiveEnvName(key) || isSensitiveEnvName(key.replace(/-/g, "_"))) return true;
  return SENSITIVE_JSON_KEYS.has(key.replace(/[_-]/g, "").toLowerCase());
}

/** Every shape pattern, in order. Each is linear in the text, so the whole is too. */
function maskShapes(text: string): string {
  let out = text;
  out = out.replace(JSON_STRING_PROP, (full, key: string) =>
    isSensitiveJsonKey(key) ? `"${key}":"${REDACTED}"` : full,
  );
  out = out.replace(BEARER, (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(tokenShapesPattern(), (_m, scheme: string) => `${scheme}${REDACTED}`);
  out = out.replace(AWS_ACCESS_KEY, REDACTED);
  out = out.replace(NPM_TOKEN, "npm_***");
  out = out.replace(BASIC_AUTH, (_m, head: string) => `${head}${REDACTED}`);
  out = out.replace(URL_USERINFO, (_m, head: string, at: string) => `${head}${REDACTED}${at}`);
  out = out.replace(URL_USERINFO_TOKEN, (m, head: string, user: string, at: string) =>
    /\d/.test(user) ? `${head}${REDACTED}${at}` : m,
  );
  out = out.replace(SLACK_WEBHOOK, (_m, head: string) => `${head}${REDACTED}`);
  out = maskJwts(out);
  out = maskKeyValues(out);
  return out;
}

/**
 * Redact secret-shaped substrings from an already-formatted log line. Idempotent,
 * allocation-light on the common (no-secret) path, and never throws.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;

  // longest first: when one registered value is a prefix of another, replacing the short
  // one first would leave the long one's tail in the output (`***12345678XYZ`)
  orderedSecrets ??= [...new Set([...registeredSecrets, ...scopedSecrets.keys()])].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of orderedSecrets) {
    if (out.includes(secret)) out = out.split(secret).join(REDACTED);
  }

  out = maskPrivateKeys(out);
  return maskShapes(out);
}

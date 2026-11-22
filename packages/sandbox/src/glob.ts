/**
 * Glob → anchored RegExp, for path allow/deny lists.
 *
 * Deliberately a small hand-rolled subset rather than a glob library: this
 * compiler is embedded VERBATIM into the standalone write-gate scripts (see
 * `writeGateSource.ts`) via `Function.prototype.toString`, which those scripts
 * then run with no module resolution available. It therefore has to be a single
 * self-contained function with no imports and no closure over module state.
 *
 * That embedding is also why the two must never diverge: the push-time gates and
 * the write-time gates decide against the same globs, and a subtly different
 * matcher on either side is a hole rather than a cosmetic difference. The path handling
 * around the compiler (normalisation, deny-list case, symlink resolution) has one definition
 * too, in `pathMatch.ts`, and is embedded the same way.
 */

import { denyMatchesGlob, matchesAnyGlob, normalizeRelativePath } from "./pathMatch.ts";

/**
 * Compile a glob to an anchored RegExp. Supports `**` (any path segments,
 * including the `**\/` "zero or more leading dirs" idiom), `*` (within a
 * segment), and `?`. Sufficient for path allow-list patterns
 * (`**\/*.tf`, `modules/**`, `*.tfvars`).
 *
 * `**` compiles to `[\s\S]*`, not `.*`: a bare `.` stops at a newline, a carriage return,
 * U+2028 and U+2029, so a file named `prod/evil\n.tf` would otherwise slip past a
 * `prod/**` deny glob while still matching an allow glob. `*` and `?` already
 * match those characters (they are negated classes).
 *
 * Every regex metacharacter is escaped, so a hostile pattern cannot smuggle
 * alternation or quantifiers into the compiled matcher.
 *
 * The returned RegExp is built from that pattern (its `source` reads as before) but
 * its `test` does not run it. A backtracking engine takes polynomial time on a glob
 * with several wildcards (`*a*a*a*a*a*b`, `**\/**\/**\/x`) and a path that nearly
 * matches, and a glob is read from a repository's own configuration. `test` instead
 * walks the same tokens once per character, keeping every position that could still
 * match, so it takes time proportional to path length times glob length whatever the
 * wildcards. Only `test` is promised; `exec`, `match` and `replace` still run the engine.
 *
 * That walk costs about a hundred times what the engine does on an ordinary path, so a glob
 * that cannot backtrack badly gets the plain RegExp: at most one `**` (a trailing one costs
 * nothing), no `*` beside a `**` that is not followed by `/`, and at most one `*` in each
 * segment. That is nearly every real glob (`**\/*.tf`, `modules/**`, `*.tfvars`,
 * `src/*\/*.ts`, `**\/prod/**`). Wildcards in different segments are separated by a literal
 * `/`, so the engine has one way to place each of them and the match stays linear.
 */
export function globToRegex(glob: string): RegExp {
  // one entry per matcher: a literal character, "?" (one char but /), "*" (any run but /),
  // "**" (any run) or "**/" (any leading directories, or none)
  const tokens: string[] = [];
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          re += "(?:[\\s\\S]*/)?";
          tokens.push("**/");
          i += 2;
        } else {
          re += "[\\s\\S]*";
          tokens.push("**");
          i += 1;
        }
      } else {
        re += "[^/]*";
        tokens.push("*");
      }
    } else if (c === "?") {
      re += "[^/]";
      tokens.push("?");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal regex metacharacters, not a template interpolation
    } else if (".+^${}()|[]\\".includes(c)) {
      re += `\\${c}`;
      tokens.push(`=${c}`);
    } else {
      re += c;
      tokens.push(`=${c}`);
    }
  }
  const size = tokens.length;
  // The engine is linear when each wildcard has one way to be placed. A literal `/` or a `**/`
  // ends a segment, and a trailing `**` matches the rest without backtracking.
  let doubles = 0;
  let stars = 0;
  let starsInSegment = 0;
  let midDouble = false;
  let backtracks = false;
  for (let i = 0; i < size; i++) {
    const token = tokens[i]!;
    if (token === "*") {
      stars++;
      if (++starsInSegment > 1) backtracks = true;
    } else if (token === "**/") {
      doubles++;
      starsInSegment = 0;
    } else if (token === "**") {
      if (i < size - 1) {
        doubles++;
        midDouble = true;
      }
    } else if (token === "=/") {
      starsInSegment = 0;
    }
  }
  if (doubles > 1 || (midDouble && stars > 0)) backtracks = true;
  if (!backtracks) return new RegExp(`^${re}$`);
  // `at[i]`: token i is the next to match. `inside[i]`: the "**/" token i has taken some
  // characters and has not yet taken its closing "/".
  let at = new Uint8Array(size + 1);
  let inside = new Uint8Array(size + 1);
  let nextAt = new Uint8Array(size + 1);
  let nextInside = new Uint8Array(size + 1);
  // a token that may match nothing hands its position on, and "**/" may start taking characters
  const settle = () => {
    for (let i = 0; i < size; i++) {
      if (at[i] === 0) continue;
      const token = tokens[i]!;
      if (token === "**/") {
        inside[i] = 1;
        at[i + 1] = 1;
      } else if (token === "*" || token === "**") {
        at[i + 1] = 1;
      }
    }
  };
  class LinearGlob extends RegExp {
    override test(input: string): boolean {
      const text = String(input);
      at.fill(0);
      inside.fill(0);
      at[0] = 1;
      settle();
      for (let k = 0; k < text.length; k++) {
        const ch = text[k]!;
        nextAt.fill(0);
        nextInside.fill(0);
        for (let i = 0; i < size; i++) {
          if (inside[i] === 1) {
            nextInside[i] = 1;
            if (ch === "/") nextAt[i + 1] = 1;
          }
          if (at[i] === 0) continue;
          const token = tokens[i]!;
          if (token === "**") nextAt[i] = 1;
          else if (token === "*") {
            if (ch !== "/") nextAt[i] = 1;
          } else if (token === "?") {
            if (ch !== "/") nextAt[i + 1] = 1;
          } else if (token !== "**/" && token[1] === ch) {
            nextAt[i + 1] = 1;
          }
        }
        [at, nextAt] = [nextAt, at];
        [inside, nextInside] = [nextInside, inside];
        settle();
      }
      return at[size] === 1;
    }
  }
  return new LinearGlob(`^${re}$`);
}

// A push checks many paths against the same few globs, so each glob is compiled once and reused.
// The cache lives here, not in `globToRegex`, because that function is embedded into the gate
// scripts and must not close over module state. The lists are small and come from one
// repository's configuration; the cap only stops a long-lived process from growing without bound.
const COMPILED_GLOB_LIMIT = 512;
const compiledGlobs = new Map<string, RegExp>();

function compileGlob(glob: string): RegExp {
  if (typeof glob !== "string") return globToRegex(glob);
  let compiled = compiledGlobs.get(glob);
  if (compiled === undefined) {
    if (compiledGlobs.size >= COMPILED_GLOB_LIMIT) compiledGlobs.clear();
    compiled = globToRegex(glob);
    compiledGlobs.set(glob, compiled);
  }
  return compiled;
}

/**
 * Whether `path` matches any glob. Normalises Windows separators, `./`, empty and `..`
 * segments (`normalizeRelativePath`); a path that escapes its root (`../x`, `/../x`)
 * matches nothing.
 */
export function isPathAllowed(path: string, globs: string[]): boolean {
  const normalized = normalizeRelativePath(path);
  if (normalized === null) return false;
  return matchesAnyGlob(normalized, globs, compileGlob);
}

/**
 * Deny-list membership: `isPathAllowed`, and also case-insensitively. macOS and Windows
 * resolve `PROD/main.tf` and `prod/main.tf` to the same file, so a case variant must not
 * slip past a protected-paths list. The write gate embeds the same `denyMatchesGlob` for its
 * own lists. Use this for every deny list, and `isPathAllowed` for allow lists, where
 * failing closed on a case difference is an inconvenience rather than a hole.
 */
export function isPathDenied(path: string, globs: string[]): boolean {
  const normalized = normalizeRelativePath(path);
  if (normalized === null) return false;
  return denyMatchesGlob(normalized, globs, compileGlob);
}

/**
 * Why a glob does not mean what a reader of `.gitignore`, CODEOWNERS or a glob library would
 * expect, or null when it is fine. This dialect has `*`, `**` and `?` only: braces, brackets,
 * a leading `!` and a trailing `/` are matched as LITERAL characters (pinned by
 * `contracts/glob-semantics.json`). On an allow list a pattern that matches nothing fails
 * closed and someone notices; on a protected-paths list it fails OPEN, so `prod/` protects
 * nothing and nothing says so. A consumer should reject or warn with this when it loads its
 * lists. Pure.
 */
// Well-known files that have no extension: an exact protected path, not a directory spelled
// without its slash. Compared case-insensitively on the last segment.
const EXTENSIONLESS_FILES = new Set([
  "brewfile",
  "codeowners",
  "dockerfile",
  "gemfile",
  "jenkinsfile",
  "justfile",
  "license",
  "makefile",
  "notice",
  "owners",
  "pipfile",
  "procfile",
  "rakefile",
  "readme",
  "vagrantfile",
]);

export function validateGlob(glob: string): string | null {
  if (glob === "") return "is empty and matches only the empty path";
  if (glob.startsWith("!"))
    return "starts with `!`: negation is not supported, it would match a literal `!`";
  if (/[{}]/.test(glob))
    return "uses braces: `{a,b}` is not supported, list each pattern separately";
  if (/[[\]]/.test(glob))
    return "uses brackets: character classes are not supported, `[` and `]` match themselves";
  if (glob.endsWith("/"))
    return "ends in `/`: it matches no file, write `dir/**` to cover a directory";
  const last = glob.split("/").pop() ?? "";
  if (
    !/[*?]/.test(glob) &&
    !/\.[A-Za-z0-9]+$/.test(last) &&
    !EXTENSIONLESS_FILES.has(last.toLowerCase())
  )
    return "has no wildcard and no file extension, so it names one path: write `dir/**` to cover a directory";
  return null;
}

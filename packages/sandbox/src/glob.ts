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
 * matcher on either side is a hole rather than a cosmetic difference.
 */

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
 */
export function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          re += "(?:[\\s\\S]*/)?";
          i += 2;
        } else {
          re += "[\\s\\S]*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal regex metacharacters, not a template interpolation
    } else if (".+^${}()|[]\\".includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * Windows separators to `/`, then empty and `.` segments dropped and `..` folded
 * (`modules/../prod/main.tf` and `modules//../prod/main.tf` are both `prod/main.tf`), so
 * a path cannot dodge a deny glob by spelling its directory the long way round.
 *
 * Returns null when a `..` has nothing left to climb out of (`../x`, `a/../../x`, and
 * `/../x` at the root of an absolute path): the path escapes its root, so it names
 * nothing a repo-relative glob could describe and matches no glob at all. A `..` never
 * pops the root or an empty segment, which would turn an escape into an in-tree path.
 * An absolute path keeps its leading `/`, so it never matches a relative glob either.
 */
function normalizeRelativePath(path: string): string | null {
  const slashed = path.replace(/\\/g, "/");
  const out: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(part);
    }
  }
  const joined = out.join("/");
  const trailing = joined !== "" && slashed.endsWith("/") ? "/" : "";
  return (slashed.startsWith("/") ? "/" : "") + joined + trailing;
}

/**
 * Whether `path` matches any glob. Normalises Windows separators, `./`, empty and `..`
 * segments; a path that escapes its root (`../x`, `/../x`) matches nothing.
 */
export function isPathAllowed(path: string, globs: string[]): boolean {
  const normalized = normalizeRelativePath(path);
  if (normalized === null) return false;
  return globs.some((g) => globToRegex(g).test(normalized));
}

/**
 * Deny-list membership: `isPathAllowed`, and also case-insensitively. macOS and Windows
 * resolve `PROD/main.tf` and `prod/main.tf` to the same file, so a case variant must not
 * slip past a protected-paths list. The write gate applies the same rule to its own copy
 * of the lists. Use this for every deny list, and `isPathAllowed` for allow lists, where
 * failing closed on a case difference is an inconvenience rather than a hole.
 */
export function isPathDenied(path: string, globs: string[]): boolean {
  if (isPathAllowed(path, globs)) return true;
  const normalized = normalizeRelativePath(path);
  if (normalized === null) return false;
  const lower = normalized.toLowerCase();
  return globs.some((g) => globToRegex(g.toLowerCase()).test(lower));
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
  if (!/[*?]/.test(glob) && !/\.[A-Za-z0-9]+$/.test(glob.split("/").pop() ?? ""))
    return "has no wildcard and no file extension, so it names one path: write `dir/**` to cover a directory";
  return null;
}

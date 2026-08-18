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
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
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

/** Whether `path` matches any glob. Normalises Windows separators and a leading `./`. */
export function isPathAllowed(path: string, globs: string[]): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
  return globs.some((g) => globToRegex(g).test(normalized));
}

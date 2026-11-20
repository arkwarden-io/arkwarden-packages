import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { globToRegex, isPathAllowed } from "./glob.ts";

// The write gates and the push gates decide against these globs, so a matcher
// that over-matches is a hole. The example tests cover the documented patterns;
// these cover arbitrary input, including hostile regex syntax in the glob.

/** A path segment: no separator, no glob wildcard, and not a `.` or `..` that normalisation folds. */
const segment = fc
  .string({ minLength: 1 })
  .filter((s) => !/[/*?\\]/.test(s) && s !== "." && s !== "..");
/** A glob with no wildcard at all — it should behave as a plain string compare. */
const literal = fc.string().filter((s) => !/[*?]/.test(s));

describe("globToRegex (properties)", () => {
  test.prop([literal, fc.string()])("a glob with no wildcard matches only itself", (glob, path) => {
    expect(globToRegex(glob).test(path)).toBe(path === glob);
  });

  test.prop([literal])("never throws on any literal, regex syntax included", (glob) => {
    expect(() => globToRegex(glob)).not.toThrow();
  });

  test.prop([segment, segment, segment])("`*` stays inside one segment", (dir, name, deeper) => {
    const re = globToRegex(`${dir}/*`);
    expect(re.test(`${dir}/${name}`)).toBe(true);
    expect(re.test(`${dir}/${name}/${deeper}`)).toBe(false);
  });

  test.prop([fc.array(segment, { maxLength: 4 }), segment])(
    "`**/` matches any depth, including none",
    (dirs, name) => {
      const path = [...dirs, `${name}.tf`].join("/");
      expect(globToRegex("**/*.tf").test(path)).toBe(true);
    },
  );
});

describe("isPathAllowed (properties)", () => {
  test.prop([fc.array(segment, { minLength: 1, maxLength: 4 })])(
    "treats `\\` and `/` and a leading `./` alike",
    (parts) => {
      const glob = parts.join("/");
      expect(isPathAllowed(parts.join("\\"), [glob])).toBe(true);
      expect(isPathAllowed(`./${glob}`, [glob])).toBe(true);
    },
  );

  test.prop([fc.string()])("an empty allow-list allows nothing", (path) => {
    expect(isPathAllowed(path, [])).toBe(false);
  });
});

/**
 * The original compiler, kept as the reference: `globToRegex` now answers `test`
 * without running its regex (so a hostile glob cannot take polynomial time), and
 * must agree with what the regex says for every glob and path.
 */
function referenceRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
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

// a small alphabet, so wildcards, separators and literals collide often
const globChar = fc.constantFrom("a", "b", "/", "*", "*", "?", ".", "A", "\n");
const pathChar = fc.constantFrom("a", "b", "/", ".", "A", "\n", "*");

describe("globToRegex agrees with the regex it compiles (properties)", () => {
  test.prop([fc.array(globChar, { maxLength: 12 }), fc.array(pathChar, { maxLength: 14 })], {
    numRuns: 3000,
  })("on every glob and path", (g, p) => {
    const glob = g.join("");
    const path = p.join("");
    expect(globToRegex(glob).test(path), JSON.stringify({ glob, path })).toBe(
      referenceRegex(glob).test(path),
    );
  });

  test.prop([fc.array(globChar, { maxLength: 10 })], { numRuns: 500 })(
    "and still reads as that regex",
    (g) => {
      const glob = g.join("");
      expect(globToRegex(glob).source).toBe(referenceRegex(glob).source);
    },
  );
});

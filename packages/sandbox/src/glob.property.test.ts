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

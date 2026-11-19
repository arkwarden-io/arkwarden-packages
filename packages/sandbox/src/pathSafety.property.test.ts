import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { resolveWithinCwd } from "./pathSafety.ts";

// The agent controls `userPath`, so the guarantee has to hold for every path it
// can spell, not just the traversal shapes the example tests name.

const base = realpathSync(mkdtempSync(join(tmpdir(), "infraweaver-pathsafety-")));

/** A plain file or directory name (no separator, never `..`-prefixed). */
const name = fc.stringMatching(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,11}$/);
/** Any relative path an agent might send, traversal included. */
const relPath = fc
  .array(fc.oneof(name, fc.constant(".."), fc.constant(".")), { minLength: 1, maxLength: 8 })
  .chain((parts) => fc.constantFrom("/", "\\").map((sep) => parts.join(sep)));

describe("resolveWithinCwd (properties)", () => {
  test.prop([relPath])("a path it returns is inside the workspace", (userPath) => {
    let resolved: string;
    try {
      resolved = resolveWithinCwd(base, userPath);
    } catch {
      return; // refusing is always allowed
    }
    const rel = relative(base, resolved);
    // a name that merely starts with two dots (`..\\x` on POSIX) is a legitimate entry
    expect(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)).toBe(false);
  });

  test.prop([fc.array(name, { minLength: 1, maxLength: 6 })])(
    "a path with no traversal is accepted",
    (parts) => {
      expect(() => resolveWithinCwd(base, parts.join("/"))).not.toThrow();
    },
  );
});

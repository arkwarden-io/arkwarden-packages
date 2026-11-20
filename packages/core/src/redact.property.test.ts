import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { _resetRegisteredSecrets, redactSecrets, registerSecret } from "./redact.ts";

// The example tests pin each pattern; these pin the guarantees a caller relies
// on for ANY surrounding text — a log line is attacker-influenced (PR titles,
// file contents, tool output), so "it works on the lines we thought of" is not
// the bar.

/** Token material in the alphabet real credentials use (base64url + `.`). */
const tokenChars = fc.constantFrom(
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.".split(""),
);
const material = (minLength: number) =>
  fc.array(tokenChars, { minLength, maxLength: 64 }).map((c) => c.join(""));

afterEach(() => _resetRegisteredSecrets());

describe("redactSecrets (properties)", () => {
  test.prop([fc.string(), material(8), fc.string()])(
    "a registered secret never survives, whatever surrounds it",
    (before, secret, after) => {
      registerSecret(secret);
      expect(redactSecrets(`${before}${secret}${after}`)).not.toContain(secret);
    },
  );

  test.prop([
    fc.string(),
    fc.constantFrom("ghp_", "github_pat_", "sk-ant-", "tmpx_"),
    material(12),
  ])(
    "a token-shaped credential loses its material and keeps its scheme",
    (before, scheme, secret) => {
      // the shape is anchored on a word boundary, so the scheme must start one
      const out = redactSecrets(`${before} ${scheme}${secret}`);
      expect(out).not.toContain(`${scheme}${secret}`);
      expect(out).toContain(scheme);
    },
  );

  test.prop([fc.string()])("is idempotent", (text) => {
    const once = redactSecrets(text);
    expect(redactSecrets(once)).toBe(once);
  });

  // free text rarely contains a credential word next to a quote, so build the text from the
  // pieces a key-value pair is made of
  const pieces = fc.constantFrom(
    "password",
    "token",
    "secret",
    "api_key",
    "=",
    ":",
    " ",
    "'",
    '"',
    "`",
    "\\",
    ",",
    ";",
    "&",
    "\n",
    "***",
    "x",
    "hunter2",
    "{",
    "}",
  );
  const pairish = fc.array(pieces, { maxLength: 40 }).map((p) => p.join(""));

  test.prop([pairish], { numRuns: 2000 })("is idempotent on key-value-shaped text", (text) => {
    const once = redactSecrets(text);
    expect(redactSecrets(once)).toBe(once);
  });

  test.prop([material(3), fc.constantFrom("'", '"', "`"), fc.constantFrom("=", ": ", " = ")], {
    numRuns: 300,
  })("a quoted credential never survives, in any quote style", (value, quote, sep) => {
    const out = redactSecrets(`before password${sep}${quote}${value}${quote} after`);
    expect(out).not.toContain(value);
  });

  test.prop([fc.string()])("never throws", (text) => {
    expect(() => redactSecrets(text)).not.toThrow();
  });
});

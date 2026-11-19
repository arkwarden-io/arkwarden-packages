import { afterEach, describe, expect, it } from "vitest";

import {
  _resetRegisteredSecrets,
  redactSecrets,
  registerSecret,
  registerTokenPrefix,
} from "./redact.ts";

// The product's own token prefix is a PARAMETER of this package, not a constant
// in it (the action passes `TOKEN_PREFIX` from its brand module). Register the
// action's real prefix here so the extracted behaviour is pinned exactly as the
// action pinned it.
registerTokenPrefix("iwvr_");

afterEach(() => {
  _resetRegisteredSecrets();
});

describe("redactSecrets — token shapes", () => {
  it("masks a host-registered prefix and tmpx_ proxy tokens, keeping the scheme", () => {
    expect(redactSecrets("token=iwvr_abcDEF1234567890")).toBe("token=iwvr_***");
    // a dotted tmpx_ proxy token (payload.signature) is consumed whole
    expect(redactSecrets("tmpx_eyJvcmciOiJhYmMifQ.ZmFrZXNpZw")).toBe("tmpx_***");
  });

  it("masks the GitHub ghp_/gho_/ghu_/ghs_/ghr_ family and fine-grained PATs", () => {
    expect(redactSecrets("ghs_0123456789abcdefABCDEF")).toBe("ghs_***");
    expect(redactSecrets("ghp_0123456789abcdefABCDEF")).toBe("ghp_***");
    expect(redactSecrets("github_pat_0123456789_abcdefABCDEF")).toBe("github_pat_***");
  });

  it("masks Anthropic keys and AWS access-key ids", () => {
    expect(redactSecrets("key sk-ant-api03-aaaaaaaaaaaaaaaaaaaa")).toBe("key sk-ant-***");
    expect(redactSecrets("AKIAZ4V6E27BEAZMNROW done")).toBe("*** done");
  });

  it("masks the credential after a Bearer scheme, keeping the word", () => {
    expect(redactSecrets("Authorization: Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig")).toBe(
      "Authorization: Bearer ***",
    );
  });

  it("does not touch ordinary text, slugs, or short tokens", () => {
    expect(redactSecrets("disk-utilization-report-v2 is fine")).toBe(
      "disk-utilization-report-v2 is fine",
    );
    expect(redactSecrets("running terraform plan for acme/infra")).toBe(
      "running terraform plan for acme/infra",
    );
    expect(redactSecrets("ghs_short")).toBe("ghs_short");
  });

  it("is idempotent — redacting an already-redacted line changes nothing", () => {
    // the sink primitive redacts a second time on lines that formatArgs already
    // redacted, so a non-idempotent pass would corrupt output on every log call.
    const once = redactSecrets("token=iwvr_abcDEF1234567890 and ghs_0123456789abcdef");
    expect(redactSecrets(once)).toBe(once);
  });
});

describe("registerTokenPrefix", () => {
  it("treats the prefix as a literal, never as a pattern", () => {
    // a prefix containing regex metacharacters must not widen the match.
    registerTokenPrefix("a.b_");
    expect(redactSecrets("a.b_0123456789abcdef")).toBe("a.b_***");
    expect(redactSecrets("axb_0123456789abcdef")).toBe("axb_0123456789abcdef");
  });

  it("is a no-op for an empty prefix — an empty alternative would match everywhere", () => {
    registerTokenPrefix("");
    expect(redactSecrets("plain-text-with-no-secrets-at-all")).toBe(
      "plain-text-with-no-secrets-at-all",
    );
  });
});

describe("redactSecrets — JSON env dumps", () => {
  it("masks values of properties whose NAME matches the sensitive-env patterns", () => {
    const dump = JSON.stringify({
      HOME: "/root",
      GITHUB_TOKEN: "ghs_xxxxxxxxxxxx",
      API_SECRET: "s",
    });
    const out = redactSecrets(dump);
    expect(out).toContain('"GITHUB_TOKEN":"***"');
    expect(out).toContain('"API_SECRET":"***"');
    expect(out).toContain('"HOME":"/root"');
  });

  it("masks the JSON-native spellings the env patterns structurally cannot match", () => {
    // Every env pattern needs a `_` separator, so these all slipped through:
    // an unprefixed word, and camelCase.
    const dump = JSON.stringify({
      token: "opaque-value-1",
      password: "opaque-value-2",
      apiKey: "opaque-value-3",
      accessToken: "opaque-value-4",
      authorization: "opaque-value-5",
      repository: "acme/platform",
    });
    const out = redactSecrets(dump);
    expect(out).toContain('"token":"***"');
    expect(out).toContain('"password":"***"');
    expect(out).toContain('"apiKey":"***"');
    expect(out).toContain('"accessToken":"***"');
    expect(out).toContain('"authorization":"***"');
    // a non-credential property is untouched
    expect(out).toContain('"repository":"acme/platform"');
  });

  it("masks an OpenCode auth.json dump — the OAuth refresh/access pair", () => {
    // The shape the action writes in codexHome.ts. `refresh` is a live OAuth
    // refresh token; neither key matched anything before.
    const dump = JSON.stringify({
      openai: {
        type: "oauth",
        refresh: "rt-aaaaaaaaaaaaaaaaaaaaaaaa",
        access: "at-bbbbbbbbbbbbbbbbbbbbbbbb",
        expires: 0,
      },
    });
    const out = redactSecrets(dump);
    expect(out).toContain('"refresh":"***"');
    expect(out).toContain('"access":"***"');
    expect(out).not.toContain("rt-aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(out).not.toContain("at-bbbbbbbbbbbbbbbbbbbbbbbb");
    // non-secret siblings survive, so the line still reads
    expect(out).toContain('"type":"oauth"');
  });
});

describe("redactSecrets — registered literals", () => {
  it("masks an exact registered value of any shape, on sight", () => {
    registerSecret("super-opaque-credential-value");
    expect(redactSecrets("leaked super-opaque-credential-value here")).toBe("leaked *** here");
  });

  it("ignores values shorter than 8 chars", () => {
    registerSecret("short");
    expect(redactSecrets("short string")).toBe("short string");
  });
});

describe("redactSecrets — shapes beyond the four token families", () => {
  const cases: [string, string, string][] = [
    ["a hyphenated JSON header key", '{"x-api-key":"abc123def456"}', '{"x-api-key":"***"}'],
    [
      "a Basic authorization header",
      "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46Z2hzX3h4eA==",
      "AUTHORIZATION: basic ***",
    ],
    [
      "a URL with a password in its userinfo",
      "cloning https://deploy:S3cretPassw0rd@git.example.com/x.git",
      "cloning https://deploy:***@git.example.com/x.git",
    ],
    ["password=", "connect password=hunter2hunter2 now", "connect password=*** now"],
    ["token: value", "token: abcdef123456", "token: ***"],
    ["a longer key ending in a credential word", "DB_PASS_TOKEN=abcdefgh", "DB_PASS_TOKEN=***"],
    ["an OpenAI project key", "key sk-proj-abcdefghijklmnop1234", "key sk-proj-***"],
    ["a Google API key", "AIzaSyA-abcdefghijklmnopqrstuvwxyz012345", "AIza***"],
    ["a Slack bot token", "xoxb-1234567890-abcdefghijkl", "xoxb-***"],
    [
      "a bare JWT",
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk next",
      "jwt *** next",
    ],
    [
      "a bearer that is standard base64",
      "Authorization: Bearer abc+def/ghijklmnop==",
      "Authorization: Bearer ***",
    ],
  ];
  for (const [name, input, expected] of cases) {
    it(`masks ${name}`, () => {
      expect(redactSecrets(input)).toBe(expected);
      // idempotent: a second pass over the output changes nothing
      expect(redactSecrets(expected)).toBe(expected);
    });
  }

  it("masks a PEM private key block, and everything after an unterminated first line", () => {
    const pem =
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQ\n-----END PRIVATE KEY-----";
    expect(redactSecrets(`key:\n${pem}\ndone`)).toBe("key:\n***\ndone");
    expect(redactSecrets("-----BEGIN RSA PRIVATE KEY-----\nMIIEow")).toBe("***");
  });

  it("leaves ordinary text and usage counters readable", () => {
    for (const text of [
      "max_tokens: 4096",
      "tokens: 12345",
      "author: Ada Lovelace",
      "a basic configuration is used",
      "see https://example.com/path and http://host:8080/x",
      "input_tokens=1200 output_tokens=300",
    ]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});

describe("registerSecret — ordering and multi-line values", () => {
  it("replaces the longer of two overlapping secrets whole, whatever the registration order", () => {
    registerSecret("password1");
    registerSecret("password12345678XYZ");
    expect(redactSecrets("value=password12345678XYZ")).toBe("value=***");
  });

  it("masks each line of a multi-line secret on its own", () => {
    registerSecret("first-line-of-secret\nsecond-line-of-secret");
    expect(redactSecrets("saw second-line-of-secret only")).toBe("saw *** only");
    expect(redactSecrets("saw first-line-of-secret only")).toBe("saw *** only");
  });
});

describe("redactSecrets — linear on hostile input", () => {
  // each string is shaped to make an unbounded run before a literal that never arrives
  // rescan the rest of the text from every start position
  const hostile: [string, string][] = [
    ["a long key-like run with no credential word", "a.".repeat(100_000)],
    ["many key-like words each followed by a separator", "xtoken:".repeat(30_000)],
    ["a key-like run ending in a credential word and no separator", `${"a".repeat(100_000)}token`],
    ["a scheme-like run with no ://", "ab+".repeat(60_000)],
    ["many schemes and user runs with no @", "http://u:".repeat(20_000)],
    ["a JWT header with no dots", `eyJ${"A".repeat(100_000)}`],
    ["many JWT-looking prefixes", "eyJAAAAAAAA.".repeat(15_000)],
    ["many PEM BEGIN markers and no END", "-----BEGIN PRIVATE KEY-----\n".repeat(5_000)],
    ["a very long single line of tokens", "password=x ".repeat(40_000)],
  ];
  for (const [name, input] of hostile) {
    it(`finishes quickly on ${name}`, () => {
      const started = performance.now();
      redactSecrets(input);
      expect(performance.now() - started).toBeLessThan(1500);
    });
  }

  it("still masks a long value and a credential in a very large text", () => {
    const filler = "log line with nothing to hide\n".repeat(20_000);
    const text = `${filler}password=${"p".repeat(10_000)}\n${filler}Authorization: Bearer abc+def/ghijklmnop==\n`;
    const out = redactSecrets(text);
    expect(out).toContain("password=***\n");
    expect(out).not.toContain("ppppp");
    expect(out).toContain("Authorization: Bearer ***");
  });
});

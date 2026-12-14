import { inspect } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

import {
  _resetRegisteredSecrets,
  MAX_REGISTERED_SECRETS,
  redactSecrets,
  registerScopedSecret,
  registerSecret,
  registerTokenPrefix,
  withSecrets,
} from "./redact.ts";

// The product's own token prefix is a PARAMETER of this package, not a constant
// in it (the action passes `TOKEN_PREFIX` from its brand module). Register the
// action's real prefix here so the extracted behaviour is pinned exactly as the
// action pinned it.
registerTokenPrefix("akw_");

afterEach(() => {
  _resetRegisteredSecrets();
});

describe("redactSecrets — token shapes", () => {
  it("masks a host-registered prefix and tmpx_ tokens, keeping the scheme", () => {
    expect(redactSecrets("token=akw_abcDEF1234567890")).toBe("token=akw_***");
    // a dotted tmpx_ token (payload.signature) is consumed whole
    expect(redactSecrets("tmpx_FAKEPAYLOAD0000.FAKESIGNATURE0000")).toBe("tmpx_***");
  });

  it("masks the GitHub ghp_/gho_/ghu_/ghs_/ghr_ family and fine-grained PATs", () => {
    expect(redactSecrets("ghs_0123456789abcdefABCDEF")).toBe("ghs_***");
    expect(redactSecrets("ghp_0123456789abcdefABCDEF")).toBe("ghp_***");
    expect(redactSecrets("github_pat_0123456789_abcdefABCDEF")).toBe("github_pat_***");
  });

  it("masks Anthropic keys and AWS access-key ids", () => {
    expect(redactSecrets("key sk-ant-api03-aaaaaaaaaaaaaaaaaaaa")).toBe("key sk-ant-***");
    expect(redactSecrets("AKIAIOSFODNN7EXAMPLE done")).toBe("*** done");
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
    const once = redactSecrets("token=akw_abcDEF1234567890 and ghs_0123456789abcdef");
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

describe("withSecrets — scoped registration", () => {
  it("masks the values inside the scope and stops once it ends", async () => {
    const inside = await withSecrets(["tenant-a-credential-1"], () =>
      redactSecrets("saw tenant-a-credential-1"),
    );
    expect(inside).toBe("saw ***");
    expect(redactSecrets("saw tenant-a-credential-1")).toBe("saw tenant-a-credential-1");
  });

  it("withdraws the values when the scope throws or rejects", async () => {
    await expect(
      withSecrets(["tenant-b-credential-2"], () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(
      withSecrets(["tenant-b-credential-2"], async () => {
        throw new Error("later");
      }),
    ).rejects.toThrow("later");
    expect(redactSecrets("tenant-b-credential-2")).toBe("tenant-b-credential-2");
  });

  it("keeps a value masked while an overlapping scope or a permanent registration holds it", async () => {
    await withSecrets(["shared-credential-3"], async () => {
      await withSecrets(["shared-credential-3"], () => undefined);
      expect(redactSecrets("shared-credential-3")).toBe("***");
    });
    expect(redactSecrets("shared-credential-3")).toBe("shared-credential-3");

    registerSecret("kept-credential-4");
    await withSecrets(["kept-credential-4"], () => undefined);
    expect(redactSecrets("kept-credential-4")).toBe("***");
  });

  it("scrubs each line of a multi-line secret, and releases them together", async () => {
    const pem = "-----BEGIN KEY-----\nabcdefghijklmnop\n-----END KEY-----";
    await withSecrets([pem, undefined, null], () => {
      expect(redactSecrets("line abcdefghijklmnop")).toBe("line ***");
    });
    expect(redactSecrets("line abcdefghijklmnop")).toBe("line abcdefghijklmnop");
  });
});

describe("registerSecret — bounded registry that fails closed", () => {
  function fill(): void {
    registerSecret("first-permanent-credential");
    for (let i = 1; i < MAX_REGISTERED_SECRETS; i++) registerSecret(`per-run-credential-${i}`);
  }

  it("throws past MAX_REGISTERED_SECRETS and never drops the secrets registered first", () => {
    fill();
    expect(() => registerSecret("one-too-many-credential")).toThrow(/withSecrets/);
    expect(redactSecrets("first-permanent-credential")).toBe("***");
    expect(redactSecrets(`per-run-credential-${MAX_REGISTERED_SECRETS - 1}`)).toBe("***");
    // the refused value is not half-registered, and the message does not echo it
    expect(redactSecrets("one-too-many-credential")).toBe("one-too-many-credential");
    try {
      registerSecret("one-too-many-credential");
    } catch (err) {
      expect(String(err)).not.toContain("one-too-many-credential");
    }
  });

  it("accepts a value that is already registered when the registry is full", () => {
    fill();
    expect(() => registerSecret("first-permanent-credential")).not.toThrow();
    expect(() => registerSecret("per-run-credential-1")).not.toThrow();
  });

  it("registers none of the lines of a multi-line value that does not fit", () => {
    for (let i = 0; i < MAX_REGISTERED_SECRETS - 1; i++) registerSecret(`filler-credential-${i}`);
    // the whole value and both lines would be three new literals, with one place left
    expect(() => registerSecret("line-one-credential\nline-two-credential")).toThrow(RangeError);
    expect(redactSecrets("line-one-credential")).toBe("line-one-credential");
    expect(redactSecrets("line-two-credential")).toBe("line-two-credential");
    expect(() => registerSecret("the-last-credential")).not.toThrow();
  });
});

describe("registerScopedSecret", () => {
  it("lasts only as long as the innermost open withSecrets scope", async () => {
    await withSecrets([], async () => {
      await new Promise((r) => setTimeout(r, 1));
      registerScopedSecret("minted-in-scope-credential");
      expect(redactSecrets("minted-in-scope-credential")).toBe("***");
    });
    expect(redactSecrets("minted-in-scope-credential")).toBe("minted-in-scope-credential");
  });

  it("does not leak between concurrent scopes, and is permanent outside any scope", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const a = withSecrets([], async () => {
      registerScopedSecret("tenant-a-scoped-credential");
      await gate;
    });
    await withSecrets([], () => undefined);
    expect(redactSecrets("tenant-a-scoped-credential")).toBe("***");
    release();
    await a;
    expect(redactSecrets("tenant-a-scoped-credential")).toBe("tenant-a-scoped-credential");

    registerScopedSecret("process-lifetime-credential");
    expect(redactSecrets("process-lifetime-credential")).toBe("***");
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

  it("stays linear on a multi-megabyte adversarial text", () => {
    for (const input of [
      "eyJAAAAAAAA-".repeat(200_000),
      "http://u:".repeat(250_000),
      "token:".repeat(300_000),
      "bearer  ".repeat(250_000),
      `${"-----BEGIN CERTIFICATE-----\n".repeat(60_000)}tail`,
    ]) {
      const started = performance.now();
      redactSecrets(input);
      expect(performance.now() - started).toBeLessThan(4000);
    }
  });

  it("still masks a long value and a credential in a very large text", () => {
    const filler = "log line with nothing to hide\n".repeat(20_000);
    const text = `${filler}password=${"p".repeat(10_000)}\n${filler}Authorization: Bearer abc+def/ghijklmnop==\n`;
    const out = redactSecrets(text);
    expect(out).toContain("password=***\n");
    expect(out).not.toContain("ppppp");
    expect(out).toContain("Authorization: Bearer ***");
  });
});

describe("redactSecrets — no length at which a secret escapes", () => {
  it("masks a private key block of any size, and one with no END marker", () => {
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n".repeat(2_000); // about 64 KiB
    const out = redactSecrets(
      `before\n-----BEGIN PRIVATE KEY-----\n${body}-----END PRIVATE KEY-----\nafter`,
    );
    expect(out).toBe("before\n***\nafter");
    // no END: masked from BEGIN to the end of the text
    const open = redactSecrets(`before\n-----BEGIN RSA PRIVATE KEY-----\n${body}`);
    expect(open).toBe("before\n***");
    expect(open).not.toContain("MIIE");
    // a later END of another kind does not close it
    expect(
      redactSecrets("-----BEGIN PRIVATE KEY-----\nabc\n-----END CERTIFICATE-----\nsecretmore"),
    ).toBe("***");
    // a certificate is not a private key
    expect(redactSecrets("-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----")).toBe(
      "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
    );
  });

  it("masks two private keys in one text", () => {
    const k = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
    expect(redactSecrets(`${k} and ${k}`)).toBe("*** and ***");
  });

  it("masks a JWT whole however long its parts are", () => {
    const jwt = `eyJ${"A".repeat(10_000)}.${"B".repeat(10_000)}.${"C".repeat(10_000)}`;
    expect(redactSecrets(`jwt ${jwt} next`)).toBe("jwt *** next");
    // a signature-less token (empty third part) is still masked
    expect(redactSecrets("eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0. rest")).toBe("*** rest");
    // not a JWT: too short, or two parts only
    expect(redactSecrets("eyJabc.def.ghi")).toBe("eyJabc.def.ghi");
    expect(redactSecrets("eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0")).toBe(
      "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0",
    );
    // a word that merely ends in eyJ is not a start
    expect(redactSecrets("xeyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.sig")).toBe(
      "xeyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.sig",
    );
  });

  it("masks a credential whose key name is longer than any prefix bound", () => {
    const name = `${"very_long_prefix_".repeat(40)}password`;
    expect(name.length).toBeGreaterThan(600);
    expect(redactSecrets(`${name}=hunter2hunter2`)).toBe(`${name}=***`);
    expect(redactSecrets(`${name}: hunter2hunter2`)).toBe(`${name}: ***`);
  });

  it("masks a password longer than any bound, in a URL and as a value", () => {
    const long = "p".repeat(20_000);
    expect(redactSecrets(`https://deploy:${long}@git.example.com/x.git`)).toBe(
      "https://deploy:***@git.example.com/x.git",
    );
    expect(redactSecrets(`password=${long}`)).toBe("password=***");
  });

  it("masks a secret wherever it falls in a text, including across 64 KiB boundaries", () => {
    const filler = "x".repeat(1000);
    const secrets = [
      "password=hunter2hunter2",
      "Authorization: Bearer abc+def/ghijklmnop==",
      "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46Z2hzX3h4eA==",
      '{"x-api-key":"abc123def456"}',
      "https://deploy:S3cretPassw0rd@git.example.com/x.git",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk",
      "ghs_0123456789abcdefABCDEF",
    ];
    // slide each secret across every offset around the usual window sizes
    for (const secret of secrets) {
      for (const size of [64 * 1024, 128 * 1024]) {
        for (let delta = -secret.length - 2; delta <= 2; delta += 1) {
          const lead = filler.repeat(Math.floor((size + delta) / 1000));
          const pad = "y".repeat((size + delta) % 1000);
          const out = redactSecrets(`${lead}${pad} ${secret} tail`);
          expect(out, `${secret} @${size + delta}`).not.toMatch(
            /hunter2hunter2|abc\+def|eC1hY2Nlc3Mt|abc123def456|S3cretPassw0rd|dBjftJeZ|ghs_0123/,
          );
        }
      }
    }
  });
});

describe("redactSecrets — quoted values and long JSON keys", () => {
  const SECRET = "hunter2hunter2";
  const cases: [string, string, string][] = [
    ["single-quoted assignment", `password='${SECRET}'`, "password='***'"],
    ["double-quoted assignment", `password="${SECRET}"`, 'password="***"'],
    ["colon with a single-quoted value", `password: '${SECRET}'`, "password: '***'"],
    ["a one-character quoted value", "password: 'x'", "password: '***'"],
    ["a quoted value with spaces", `password: 'hunter two words'`, "password: '***'"],
    ["a backtick-quoted value", `token: \`${SECRET}\``, "token: `***`"],
    ["an escaped quote inside the value", `password: 'it\\'s ${SECRET}'`, "password: '***'"],
    [
      "a JSON document that was itself stringified",
      `{"msg":"login password=\\"${SECRET}\\" ok"}`,
      '{"msg":"login password=\\"***\\" ok"}',
    ],
    ["a numeric JSON value", '{"token": 12345678901234}', '{"token": ***'],
    ["a single-quoted JSON-ish pair", `{'password':'${SECRET}'}`, "{'password':'***'}"],
    ["a comma inside an unquoted value", "password=ab,cdefghij", "password=***"],
    ["a quoted value after a multi-line gap", `password:\n    '${SECRET}'`, "password:\n    '***'"],
  ];
  for (const [name, input, expected] of cases) {
    it(`masks ${name}`, () => {
      const out = redactSecrets(input);
      expect(out).toBe(expected);
      expect(out).not.toContain(SECRET);
      expect(redactSecrets(out)).toBe(out);
    });
  }

  it("masks what util.inspect prints for an object holding credentials", () => {
    const dump = inspect(
      { user: "bob", password: SECRET, token: "abcdefghijkl", n: 1 },
      { breakLength: Infinity },
    );
    expect(dump).toContain(`password: '${SECRET}'`);
    const out = redactSecrets(dump);
    expect(out).toBe("{ user: 'bob', password: '***', token: '***', n: 1 }");
    // a value that holds both kinds of quote is printed in backticks
    const mixed = redactSecrets(
      inspect({ password: `it's "${SECRET}"` }, { breakLength: Infinity }),
    );
    expect(mixed).not.toContain(SECRET);
  });

  it("masks a quoted value that is cut off, to the end of its line only", () => {
    expect(redactSecrets(`password: '${SECRET}`)).toBe("password: '***");
    expect(redactSecrets(`password="${SECRET}\nnext line stays`)).toBe(
      'password="***\nnext line stays',
    );
    expect(redactSecrets(`password='${SECRET}\\`)).toBe("password='***");
  });

  it("masks a JSON value whose key name is longer than 128 characters", () => {
    for (const key of [
      `${"a".repeat(130)}_token`,
      `${"a".repeat(130)}password`,
      "b".repeat(5000),
    ]) {
      const sensitive = key !== "b".repeat(5000);
      const out = redactSecrets(`{"${key}":"SECRETVALUE123","other":"visible"}`);
      if (sensitive) expect(out).toBe(`{"${key}":"***","other":"visible"}`);
      else expect(out).toContain("SECRETVALUE123");
    }
    // a long name that is sensitive only by the env-var patterns, not by a credential word
    const out = redactSecrets(`{"${"a".repeat(500)}_AUTH_JSON":"SECRETVALUE123"}`);
    expect(out).not.toContain("SECRETVALUE123");
  });

  it("leaves a value that is already masked, and ordinary quoted text, alone", () => {
    for (const text of [
      "token=akw_***",
      "token:***@host",
      "password: '***'",
      "password=''",
      'password=""',
      "the password is 'x' and the tokens are 'y'",
      'say "password" aloud',
    ]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});

describe("redactSecrets — time on input that carries a mask near every credential word", () => {
  // `token=` runs with `***` within the old 4096-character look-ahead of every start cost
  // about 4000 comparisons per character: 11 s for 4 MB
  const blocks: [string, string][] = [
    ["token= x680 then ***", `${"token=".repeat(680)}***`],
    ["pwd= x1000 then ***", `${"pwd=".repeat(1000)}***`],
    ["password: ' x400 then ***", `${"password: '".repeat(400)}***`],
  ];
  for (const [name, block] of blocks) {
    // a wall-clock ceiling: a loaded runner can miss it once, a regression misses it every time
    it(`takes linear time on 4 MB of ${name}`, { retry: 2 }, () => {
      const text = block.repeat(Math.ceil((4 * 1024 * 1024) / block.length));
      const started = performance.now();
      redactSecrets(text);
      // measured at roughly 0.1 s; the old look-ahead needed 8 to 11 s
      expect(performance.now() - started).toBeLessThan(2000);
    });
  }

  it("scales linearly: 4x the text takes far less than 16x the time", () => {
    const block = `${"token=".repeat(680)}***`;
    const time = (bytes: number) => {
      const text = block.repeat(Math.ceil(bytes / block.length));
      const started = performance.now();
      redactSecrets(text);
      return performance.now() - started;
    };
    time(256 * 1024); // warm up
    const small = Math.max(time(512 * 1024), 5);
    const large = time(2 * 1024 * 1024);
    expect(large / small).toBeLessThan(10);
  });
});

describe("redactSecrets — escaped quotes", () => {
  it("masks a value behind a run of escaping backslashes, closing at a quote with as many", () => {
    expect(redactSecrets('{"m":"password=\\\\\\"hunter2hunter2\\\\\\" ok"}')).toBe(
      '{"m":"password=\\\\\\"***\\\\\\" ok"}',
    );
    // fewer backslashes before the quote do not close it
    expect(redactSecrets('password=\\\\"abc\\"def\\\\" tail')).toBe('password=\\\\"***\\\\" tail');
  });

  it("stays linear on a long run of backslashes around a quote", () => {
    const run = "\\".repeat(1_000_000);
    for (const input of [
      `password=${run}"${run}`,
      `password=${run}"x${run}"`,
      `password=${run}'${"\\'".repeat(500_000)}`,
      `${`password=${"\\".repeat(1000)}"${"\\".repeat(999)}x`.repeat(1000)}`,
    ]) {
      const started = performance.now();
      const out = redactSecrets(input);
      expect(performance.now() - started).toBeLessThan(1500);
      expect(out).toContain("***");
    }
  });
});

describe("redactSecrets — further shapes", () => {
  const cases: [string, string, string][] = [
    [
      "a PGP private key block",
      "k\n-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQdGBF\n-----END PGP PRIVATE KEY BLOCK-----\nafter",
      "k\n***\nafter",
    ],
    [
      "an RFC 4716 SSH2 private key",
      "k ---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----\nP2/56w\n---- END SSH2 ENCRYPTED PRIVATE KEY ---- after",
      "k *** after",
    ],
    [
      "a JWT right after an underscore",
      "x_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij",
      "x_***",
    ],
    [
      "a token alone in a URL's userinfo",
      "https://abcdefghijklmnop1234567890@dev.azure.com/org",
      "https://***@dev.azure.com/org",
    ],
    [
      "a URL password with an unencoded @",
      "https://user:pa@ss@github.com/x",
      "https://user:***@github.com/x",
    ],
    ["an npm token", `npm_${"a1".repeat(18)}`, "npm_***"],
    ["a Google OAuth access token", "ya29.a0AfH6SMBxxxxxxxxxxxxxxxx", "ya29.***"],
    ["a Stripe live key", "sk_live_abcdefghijklmnop1234", "sk_live_***"],
    [
      "a Slack webhook URL",
      "post to https://hooks.slack.com/services/T000/B000/XXXXXXXX now",
      "post to https://hooks.slack.com/services/*** now",
    ],
    [
      "an Azure SAS signature",
      "https://x.blob.core.windows.net/c?sv=1&sig=abc%2Fdef&se=2",
      "https://x.blob.core.windows.net/c?sv=1&sig=***&se=2",
    ],
    [
      "an Authorization Token header",
      "Authorization: Token abcdefghijkl",
      "Authorization: Token ***",
    ],
  ];
  for (const [name, input, expected] of cases) {
    it(`masks ${name}`, () => {
      expect(redactSecrets(input)).toBe(expected);
      expect(redactSecrets(expected)).toBe(expected);
    });
  }

  it("leaves names, certificates and lifecycle variables readable", () => {
    for (const text of [
      "https://deploy-bot-account-xx@host/x",
      "ssh://git@github.com/org/repo",
      "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
      "npm_config_registry=https://registry.npmjs.org npm_package_version",
      "signature: ok sig-file.txt",
    ]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});

describe("quoted values with a doubled quote, and secrets that end in the mask", () => {
  it("masks the whole of a SQL-style quoted value that doubles its quote", () => {
    expect(redactSecrets("password='it''s secret' ok")).toBe("password='***' ok");
    expect(redactSecrets('password="say ""hi"" now" ok')).toBe('password="***" ok');
    expect(redactSecrets("connect password='it''s secret'")).not.toContain("secret");
  });

  it("still ends a quoted value at its closing quote", () => {
    expect(redactSecrets("password='abc' user='bob'")).toBe("password='***' user='bob'");
    expect(redactSecrets("password='' user='bob'")).toBe("password='' user='bob'");
  });

  it("masks a secret that ends in three asterisks, and keeps a prefix mask", () => {
    expect(redactSecrets("password=Zq9xK2mP7wL***")).toBe("password=***");
    expect(redactSecrets("token: abcdef123456***")).toBe("token: ***");
    expect(redactSecrets("token=akw_***")).toBe("token=akw_***");
    expect(redactSecrets("token=sk-ant-***")).toBe("token=sk-ant-***");
    expect(redactSecrets("password=***")).toBe("password=***");
    expect(redactSecrets("url token:***@host")).toBe("url token:***@host");
  });

  it("stays idempotent", () => {
    for (const text of [
      "password='it''s secret'",
      "password=Zq9xK2mP7wL***",
      "token=akw_abcDEF12",
    ]) {
      const once = redactSecrets(text);
      expect(redactSecrets(once)).toBe(once);
    }
  });
});

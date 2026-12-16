import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setLogger } from "@arkwarden/core/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  publishWritePolicy,
  seedWritePolicy,
  type WritePolicy,
  writePolicyPath,
} from "./writePolicy.ts";

const FILENAME = "test-write-policy.json";

const policy: WritePolicy = {
  mode: "Guarded",
  root: "/repo",
  allowed: ["**/*.tf"],
  protected: ["prod/**"],
  vendored: [".arkwarden/modules/**"],
};

let dir: string;
const warning = vi.fn();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "write-policy-"));
  warning.mockClear();
  setLogger({ info: () => {}, warning, error: () => {}, success: () => {}, debug: () => {} });
});

afterEach(() => {
  setLogger(undefined);
  rmSync(dir, { recursive: true, force: true });
});

describe("publishWritePolicy", () => {
  it("publishes the derived policy as JSON at the named path", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    const written = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
    expect(written).toEqual(policy);
    expect(warning).not.toHaveBeenCalled();
  });

  it("warns about each glob this dialect would match literally, and still publishes the policy as given", () => {
    const odd: WritePolicy = {
      ...policy,
      allowed: ["**/*.{tf,tfvars}"],
      protected: ["prod/", "**/*.tf"],
      vendored: ["!vendor/**"],
    };
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => odd });
    const messages = warning.mock.calls.map((c) => String(c[0]));
    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain("the allowed path glob `**/*.{tf,tfvars}` uses braces");
    expect(messages[1]).toContain("the protected path glob `prod/` ends in `/`");
    expect(messages[2]).toContain("the vendored path glob `!vendor/**` starts with `!`");
    expect(JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"))).toEqual(odd);
  });

  it("publishes the no-restriction record for a null policy (clearing = publishing, not deleting)", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    const written = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
    expect(written).toEqual({ mode: "" });
  });

  it("leaves nothing but the policy file behind", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(readdirSync(dir)).toEqual([FILENAME]);
  });

  it("writes in place: the inode is kept, so a read-only mount a shell holds on the file stays current", () => {
    seedWritePolicy(dir, FILENAME);
    const target = writePolicyPath(dir, FILENAME);
    const ino = statSync(target).ino;
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    expect(statSync(target).ino).toBe(ino);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ mode: "" });
  });

  it("is not stopped by anything planted at a predictable staging name", () => {
    seedWritePolicy(dir, FILENAME);
    mkdirSync(`${writePolicyPath(dir, FILENAME)}.${process.pid}.tmp`);
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"))).toEqual(policy);
  });

  it("never writes through a link planted at the policy path", () => {
    const victim = join(dir, "victim.txt");
    writeFileSync(victim, "keep");
    symlinkSync(victim, writePolicyPath(dir, FILENAME));
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(readFileSync(victim, "utf8")).toBe("keep");
    expect(warning).toHaveBeenCalled();
  });

  it("never writes into a file that has a second link", () => {
    seedWritePolicy(dir, FILENAME);
    const alias = join(dir, "alias.json");
    linkSync(writePolicyPath(dir, FILENAME), alias);
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(readFileSync(alias, "utf8")).toBe('{"mode":""}');
    expect(warning).toHaveBeenCalled();
  });

  it("does not block when the policy path is a FIFO, and warns", () => {
    expect(spawnSync("mkfifo", [writePolicyPath(dir, FILENAME)]).status).toBe(0);
    // a blocking open would stall the child until the timeout kills it, which reports a signal
    const script = join(dir, "publish.mts");
    const module = fileURLToPath(new URL("./writePolicy.ts", import.meta.url));
    writeFileSync(
      script,
      `import { publishWritePolicy } from ${JSON.stringify(module)};
publishWritePolicy({ tmpdir: ${JSON.stringify(dir)}, filename: ${JSON.stringify(FILENAME)}, buildPolicy: () => ({ mode: "Guarded", root: "/repo", allowed: [], protected: [], vendored: [] }) });
console.log("done");`,
    );
    const result = spawnSync(process.execPath, ["--conditions=@arkwarden/source", script], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(result.signal).toBeNull();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("done");
  });

  it("refuses a directory at the policy path rather than replacing it", () => {
    mkdirSync(writePolicyPath(dir, FILENAME));
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(statSync(writePolicyPath(dir, FILENAME)).isDirectory()).toBe(true);
    expect(warning).toHaveBeenCalled();
  });

  it("creates the file exclusively when none was seeded", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(statSync(writePolicyPath(dir, FILENAME)).mode & 0o777).toBe(0o644);
  });

  it("refuses every write, rather than leaving a permissive record in force, when a restriction cannot be published", () => {
    // the earlier record is the permissive no-mode one
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    const target = writePolicyPath(dir, FILENAME);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ mode: "" });
    // a policy that cannot be serialised fails the write after the build succeeded
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    publishWritePolicy({
      tmpdir: dir,
      filename: FILENAME,
      buildPolicy: () => circular as unknown as WritePolicy,
    });
    expect(() => JSON.parse(readFileSync(target, "utf8"))).toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("every native write is refused until one is published"),
    );
    expect(readdirSync(dir)).toEqual([FILENAME]);
    // and a later successful publish restores a usable policy
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(policy);
  });

  // the load-bearing property of the thunk parameter: deriving the policy can
  // itself throw, and this runs on a hot path that must never fail a run.
  it("never throws when the BUILDER throws — warns and refuses every write, not leaving a record in force", () => {
    const target = writePolicyPath(dir, FILENAME);
    for (const earlier of [(): WritePolicy | null => policy, (): WritePolicy | null => null]) {
      publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: earlier });
      expect(() =>
        publishWritePolicy({
          tmpdir: dir,
          filename: FILENAME,
          buildPolicy: () => {
            throw new Error("repo root unresolvable");
          },
        }),
      ).not.toThrow();
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining("every native write is refused until one is published"),
      );
      // neither the earlier restriction nor the permissive no-mode record stays in force: the
      // file is one no gate can parse, which they answer by refusing every write
      expect(() => JSON.parse(readFileSync(target, "utf8"))).toThrow();
      warning.mockClear();
    }
    // and a later successful publish restores a usable policy
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(policy);
  });

  it("never throws when the tmpdir is unusable — degrades to no policy published", () => {
    expect(() =>
      publishWritePolicy({
        tmpdir: join(dir, "does", "not", "exist"),
        filename: FILENAME,
        buildPolicy: () => policy,
      }),
    ).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("push-time guardrails still apply"),
    );
  });

  it("replaces a longer record without leaving a tail of the old one", () => {
    publishWritePolicy({
      tmpdir: dir,
      filename: FILENAME,
      buildPolicy: () => ({ ...policy, allowed: ["**/*.tf", "**/*.tfvars", "**/*.hcl"] }),
    });
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    expect(readFileSync(writePolicyPath(dir, FILENAME), "utf8")).toBe('{"mode":""}');
  });
});

describe("seedWritePolicy", () => {
  it("creates the file, holding the no-restriction record", () => {
    seedWritePolicy(dir, FILENAME);
    const target = writePolicyPath(dir, FILENAME);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ mode: "" });
    expect(statSync(target).isFile()).toBe(true);
  });

  it("keeps the inode, and the record, when it runs again", () => {
    seedWritePolicy(dir, FILENAME);
    const target = writePolicyPath(dir, FILENAME);
    const ino = statSync(target).ino;
    seedWritePolicy(dir, FILENAME);
    expect(statSync(target).ino).toBe(ino);
  });

  it("throws for a name that is not a plain, singly linked file", () => {
    mkdirSync(writePolicyPath(dir, FILENAME));
    expect(() => seedWritePolicy(dir, FILENAME)).toThrow();

    const other = mkdtempSync(join(tmpdir(), "write-policy-"));
    try {
      seedWritePolicy(other, FILENAME);
      linkSync(writePolicyPath(other, FILENAME), join(other, "alias.json"));
      expect(() => seedWritePolicy(other, FILENAME)).toThrow(/more than one link/);
      const linked = mkdtempSync(join(tmpdir(), "write-policy-"));
      try {
        writeFileSync(join(linked, "real.json"), "{}");
        symlinkSync(join(linked, "real.json"), writePolicyPath(linked, FILENAME));
        expect(() => seedWritePolicy(linked, FILENAME)).toThrow();
      } finally {
        rmSync(linked, { recursive: true, force: true });
      }
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

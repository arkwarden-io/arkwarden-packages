import { delimiter, join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLogger } from "./logger.ts";
import {
  ensurePackageManager,
  type PackageManagerSpec,
  type ProcessRunner,
  packageManagerBinDir,
  resolvePackageManagerSpec,
} from "./packageManager.ts";

vi.mock("node:fs", () => ({
  existsSync: vi.fn(() => true),
}));

vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async () => "{}"),
}));

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

const existsSyncMock = vi.mocked(existsSync);
const readFileMock = vi.mocked(readFile);

// The action's copy of this suite mocked `#app/utils/cli` for the logger and
// `#app/utils/subprocess` for spawn. Both are seams now: the logger is installed
// with setLogger, and the runner is an argument. That is why this suite had to
// move — a module-path mock cannot reach either.
const warningMock = vi.fn();
const spawnMock = vi.fn<ProcessRunner>();

function installLogger() {
  setLogger({
    info: vi.fn(),
    debug: vi.fn(),
    warning: warningMock,
    error: vi.fn(),
    success: vi.fn(),
  });
}

afterEach(() => {
  setLogger(undefined);
});

function spawnResult(init: { exitCode?: number; stdout?: string; stderr?: string } = {}) {
  return {
    exitCode: init.exitCode ?? 0,
    stdout: init.stdout ?? "",
    stderr: init.stderr ?? "",
    durationMs: 1,
  };
}

function mockPackageJson(pkg: unknown): void {
  existsSyncMock.mockReturnValue(true);
  readFileMock.mockResolvedValue(JSON.stringify(pkg));
}

describe("resolvePackageManagerSpec", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installLogger();
  });

  it("returns null when package.json does not exist", async () => {
    existsSyncMock.mockReturnValue(false);
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
    expect(existsSyncMock).toHaveBeenCalledWith(join("/repo", "package.json"));
  });

  it("returns null and warns when package.json is unparseable", async () => {
    existsSyncMock.mockReturnValue(true);
    readFileMock.mockResolvedValue("{nope");
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("failed to parse"));
  });

  it("returns null with a warning, never throws, for a package.json that is not an object", async () => {
    for (const body of [null, 5, "pnpm", [], true]) {
      warningMock.mockClear();
      mockPackageJson(body);
      await expect(resolvePackageManagerSpec("/repo"), JSON.stringify(body)).resolves.toBeNull();
      expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("not an object"));
    }
  });

  it("returns null with a warning for a packageManager that is not a string", async () => {
    for (const packageManager of [5, true, {}, ["pnpm@9.0.0"], null]) {
      warningMock.mockClear();
      mockPackageJson({ packageManager });
      await expect(
        resolvePackageManagerSpec("/repo"),
        JSON.stringify(packageManager),
      ).resolves.toBeNull();
      if (packageManager !== null) {
        expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("not a string"));
      }
    }
  });

  it("returns null for a devEngines.packageManager whose name or version is not a string, and keeps a valid packageManager", async () => {
    for (const field of [
      { name: "pnpm", version: 9 },
      { name: 7, version: "9.0.0" },
      "pnpm",
      5,
      [],
      { name: ["pnpm"], version: "9.0.0" },
    ]) {
      mockPackageJson({ devEngines: { packageManager: field } });
      await expect(resolvePackageManagerSpec("/repo"), JSON.stringify(field)).resolves.toBeNull();
      mockPackageJson({ devEngines: { packageManager: field }, packageManager: "pnpm@9.1.0" });
      await expect(
        resolvePackageManagerSpec("/repo"),
        JSON.stringify(field),
      ).resolves.toMatchObject({
        name: "pnpm",
        version: "9.1.0",
      });
    }
    mockPackageJson({ devEngines: null });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
  });

  it("returns the canonical version for a `v`-prefixed or padded one", async () => {
    mockPackageJson({ packageManager: "pnpm@v9.1.0" });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toMatchObject({
      version: "9.1.0",
      concrete: true,
    });
    mockPackageJson({ devEngines: { packageManager: { name: "pnpm", version: " v9.2.0 " } } });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toMatchObject({
      version: "9.2.0",
      concrete: true,
    });
  });

  it("describes a non-Error rejection instead of logging [object Object]", async () => {
    // Why this site now uses `errorMessage` rather than the inline
    // `err instanceof Error ? err.message : String(err)` it carried: `String()`
    // on a thrown object yields "[object Object]", which tells the reader of a
    // warning nothing at all. Node rejects fs calls with Error objects, but
    // this is the failure path — the one place a caller cannot be sure what it
    // is handed, and the only reason the ternary existed.
    existsSyncMock.mockReturnValue(true);
    readFileMock.mockRejectedValue({ code: "EACCES", path: "/repo/package.json" });

    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();

    const warned = warningMock.mock.calls.at(-1)?.[0] as string;
    expect(warned).not.toContain("[object Object]");
    expect(warned).toContain("EACCES");
  });

  it("returns null when neither field is declared", async () => {
    mockPackageJson({});
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
  });

  it("parses packageManager field and keeps the integrity hash apart from the version", async () => {
    mockPackageJson({ packageManager: "pnpm@11.1.1+sha512.abcdef" });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toEqual({
      name: "pnpm",
      version: "11.1.1",
      concrete: true,
      integrity: "sha512.abcdef",
      source: "packageManager",
    });
  });

  it("flags range versions as non-concrete", async () => {
    mockPackageJson({ packageManager: "yarn@^4.0.0" });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toEqual({
      name: "yarn",
      version: "^4.0.0",
      concrete: false,
      source: "packageManager",
    });
  });

  it("rejects unsupported packageManager names with a warning", async () => {
    mockPackageJson({ packageManager: "lerna@9.0.0" });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("unknown packageManager"));
  });

  it("never lets a manifest string start a new log line", async () => {
    // `::` at the start of a line is a GitHub Actions workflow command, and a JSON "\n" in a
    // checked-out package.json decodes to a real newline
    const forged = "x@1\n::add-mask::secret\r::warning::forged";
    installLogger();
    for (const pkg of [
      { packageManager: forged },
      { devEngines: { packageManager: { name: forged, version: "1.0.0" } } },
      {
        devEngines: { packageManager: { name: "pnpm", version: `^1\n::stop-commands::` } },
        packageManager: "pnpm@1.0.0",
      },
    ]) {
      warningMock.mockClear();
      mockPackageJson(pkg);
      await resolvePackageManagerSpec("/repo");
      expect(warningMock).toHaveBeenCalled();
      for (const [message] of warningMock.mock.calls) {
        expect(String(message)).not.toMatch(/[\r\n]/);
      }
    }
  });

  it("escapes a parse error that echoes the manifest text", async () => {
    installLogger();
    existsSyncMock.mockReturnValue(true);
    // V8 quotes the source in its message, line breaks and all
    readFileMock.mockResolvedValue('{\n"a": nope\n::add-mask::x\n}');
    await resolvePackageManagerSpec("/repo");
    expect(warningMock).toHaveBeenCalledTimes(1);
    expect(String(warningMock.mock.calls[0]?.[0])).not.toMatch(/[\r\n]/);
  });

  it("rejects a packageManager value without a name", async () => {
    mockPackageJson({ packageManager: "@11.0.0" });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
  });

  it("parses devEngines.packageManager", async () => {
    mockPackageJson({ devEngines: { packageManager: { name: "pnpm", version: " 11.0.0 " } } });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toEqual({
      name: "pnpm",
      version: "11.0.0",
      concrete: true,
      source: "devEngines",
    });
  });

  it("ignores devEngines entries missing name or version", async () => {
    mockPackageJson({ devEngines: { packageManager: { name: "pnpm" } } });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
  });

  it("rejects unsupported devEngines names with a warning", async () => {
    mockPackageJson({ devEngines: { packageManager: { name: "vlt", version: "1.0.0" } } });
    await expect(resolvePackageManagerSpec("/repo")).resolves.toBeNull();
    expect(warningMock).toHaveBeenCalledWith(
      expect.stringContaining("unknown devEngines.packageManager.name"),
    );
  });

  it("prefers devEngines when the two fields name different managers", async () => {
    mockPackageJson({
      packageManager: "yarn@4.0.0",
      devEngines: { packageManager: { name: "pnpm", version: "^11.0.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.name).toBe("pnpm");
    expect(spec?.source).toBe("devEngines");
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("disagrees"));
  });

  it("uses a concrete devEngines version, warning when packageManager disagrees", async () => {
    mockPackageJson({
      packageManager: "pnpm@11.2.0",
      devEngines: { packageManager: { name: "pnpm", version: "11.1.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.version).toBe("11.1.0");
    expect(spec?.source).toBe("devEngines");
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("disagrees"));
  });

  it("keeps a concrete devEngines version without warning when both agree", async () => {
    mockPackageJson({
      packageManager: "pnpm@11.1.0",
      devEngines: { packageManager: { name: "pnpm", version: "11.1.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.version).toBe("11.1.0");
    expect(warningMock).not.toHaveBeenCalled();
  });

  it("prefers a concrete packageManager that satisfies the devEngines range", async () => {
    mockPackageJson({
      packageManager: "pnpm@11.2.3",
      devEngines: { packageManager: { name: "pnpm", version: "^11.0.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec).toEqual({
      name: "pnpm",
      version: "11.2.3",
      concrete: true,
      source: "packageManager",
    });
  });

  it("falls back to devEngines when packageManager does not satisfy the range", async () => {
    mockPackageJson({
      packageManager: "pnpm@10.0.0",
      devEngines: { packageManager: { name: "pnpm", version: "^11.0.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.source).toBe("devEngines");
    expect(spec?.version).toBe("^11.0.0");
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("does not satisfy"));
  });

  it("falls back to devEngines when both are ranges without warning", async () => {
    mockPackageJson({
      packageManager: "pnpm@^11.0.0",
      devEngines: { packageManager: { name: "pnpm", version: "^11.0.0" } },
    });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.source).toBe("devEngines");
    expect(warningMock).not.toHaveBeenCalled();
  });

  it("falls back to packageManager when devEngines is absent", async () => {
    mockPackageJson({ packageManager: "npm@10.9.0" });
    const spec = await resolvePackageManagerSpec("/repo");
    expect(spec?.name).toBe("npm");
    expect(spec?.source).toBe("packageManager");
  });
});

describe("packageManagerBinDir", () => {
  it("nests pm-bin under the run tmpdir", () => {
    expect(packageManagerBinDir("/tmp/run")).toBe(join("/tmp/run", "pm-bin"));
  });
});

describe("ensurePackageManager", () => {
  const binDir = join("/tmp/run", "pm-bin");
  let originalPath: string | undefined;

  function spec(overrides: Partial<PackageManagerSpec> = {}): PackageManagerSpec {
    return {
      name: "pnpm",
      version: "11.1.1",
      concrete: true,
      source: "packageManager",
      ...overrides,
    };
  }

  /** the runner is an argument now, so every case passes the same mock in. */
  function ensure(s: PackageManagerSpec = spec()) {
    return ensurePackageManager({ spec: s, binDir, run: spawnMock });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    installLogger();
    originalPath = process.env.PATH;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
  });

  it("returns true for npm without spawning anything", async () => {
    await expect(ensure(spec({ name: "npm" }))).resolves.toBe(true);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("returns false for managers corepack does not ship (bun)", async () => {
    await expect(ensure(spec({ name: "bun" }))).resolves.toBe(false);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("returns false for range versions with a warning", async () => {
    const result = await ensure(spec({ version: "^11.0.0", concrete: false }));
    expect(result).toBe(false);
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("requires a concrete pin"));
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("short-circuits when the requested version is already active", async () => {
    spawnMock.mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" }));
    await expect(ensure()).resolves.toBe(true);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(
      expect.objectContaining({ cmd: "pnpm", args: ["--version"] }),
    );
  });

  it("lets no file around the working directory pick the program that answers", async () => {
    spawnMock.mockResolvedValue(spawnResult({ exitCode: 1 }));
    await ensure();
    expect(spawnMock.mock.calls.length).toBeGreaterThan(1);
    for (const [call] of spawnMock.mock.calls) {
      expect(call.env).toMatchObject({
        YARN_IGNORE_PATH: "1",
        COREPACK_ENV_FILE: "0",
        COREPACK_ENABLE_PROJECT_SPEC: "0",
      });
    }
  });

  it("returns false when corepack enable fails", async () => {
    spawnMock
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // pnpm --version
      .mockResolvedValueOnce(spawnResult({ exitCode: 1, stderr: "enable broke" })); // enable
    await expect(ensure()).resolves.toBe(false);
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("corepack enable failed"));
  });

  it("returns false when corepack prepare fails, leaving PATH alone", async () => {
    process.env.PATH = "/usr/bin";
    spawnMock
      .mockResolvedValueOnce(spawnResult({ stdout: "10.0.0\n" })) // wrong version active
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult({ exitCode: 1, stderr: "" })); // prepare fails
    await expect(ensure()).resolves.toBe(false);
    expect(process.env.PATH).toBe("/usr/bin");
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("(empty)"));
  });

  it("returns true on full corepack success and verifies the resolved version", async () => {
    spawnMock
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // not on PATH yet
      .mockImplementationOnce(async (call) => {
        // exercise the corepack stream-forwarding callbacks
        call.onStdout?.("");
        call.onStderr?.("");
        return spawnResult(); // enable ok
      })
      .mockResolvedValueOnce(spawnResult()) // prepare ok
      .mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" })); // verify
    await expect(ensure()).resolves.toBe(true);
    expect(warningMock).not.toHaveBeenCalled();
    expect(spawnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: "corepack",
        args: ["enable", "--install-directory", binDir, "pnpm"],
      }),
    );
    expect(spawnMock).toHaveBeenCalledWith(
      expect.objectContaining({ cmd: "corepack", args: ["prepare", "pnpm@11.1.1", "--activate"] }),
    );
  });

  it("hands the pinned integrity hash to corepack and does not trust a binary already on PATH", async () => {
    spawnMock
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult()) // prepare ok
      .mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" })); // verify
    await expect(
      ensurePackageManager({
        spec: {
          name: "pnpm",
          version: "11.1.1",
          concrete: true,
          integrity: "sha512.abcdef",
          source: "packageManager",
        },
        binDir,
        run: spawnMock,
      }),
    ).resolves.toBe(true);
    expect(spawnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: "corepack",
        args: ["prepare", "pnpm@11.1.1+sha512.abcdef", "--activate"],
      }),
    );
    // the probe of the version already on PATH is skipped for a pinned hash: corepack goes first
    expect(spawnMock.mock.calls[0]?.[0]).toMatchObject({ cmd: "corepack" });
  });

  it("puts the shim dir first on PATH once the pin resolves", async () => {
    process.env.PATH = "/usr/bin";
    spawnMock
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // not on PATH yet
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult()) // prepare ok
      .mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" })); // verify
    await expect(ensure()).resolves.toBe(true);
    expect(process.env.PATH).toBe(`${binDir}${delimiter}/usr/bin`);
  });

  it("returns false and restores PATH when it still resolves to another version", async () => {
    process.env.PATH = "/usr/bin";
    spawnMock
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // not on PATH yet
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult()) // prepare ok
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })); // verify fails → null
    await expect(ensure()).resolves.toBe(false);
    expect(process.env.PATH).toBe("/usr/bin");
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining("(missing)"));
  });

  it("escapes the integrity suffix and corepack output when a prepare fails", async () => {
    // a pinned hash skips the "already on PATH" probe, so the first call is `corepack enable`
    spawnMock
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult({ exitCode: 1, stderr: "bad\n::add-mask::y\n" })); // prepare fails
    await ensure(spec({ integrity: "sha512.abc\n::stop-commands::" }));
    expect(warningMock).toHaveBeenCalledTimes(1);
    expect(String(warningMock.mock.calls[0]?.[0])).not.toMatch(/[\r\n]/);
  });

  it("starts every host call where no settings file above the run directory applies", async () => {
    spawnMock
      .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // not on PATH yet
      .mockResolvedValueOnce(spawnResult()) // enable ok
      .mockResolvedValueOnce(spawnResult()) // prepare ok
      .mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" })); // verify
    await ensure();
    expect(spawnMock).toHaveBeenCalledTimes(4);
    for (const [call] of spawnMock.mock.calls) {
      expect(call.cwd).toBe(parse(process.cwd()).root);
      expect(call.env).toMatchObject({
        YARN_IGNORE_PATH: "1",
        COREPACK_ENV_FILE: "0",
        COREPACK_ENABLE_PROJECT_SPEC: "0",
      });
    }
  });

  it("gives corepack the proxy and CA settings of the host", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.test:3128");
    vi.stubEnv("SSL_CERT_FILE", "/etc/ca.pem");
    try {
      spawnMock
        .mockResolvedValueOnce(spawnResult({ exitCode: 1 })) // not on PATH yet
        .mockResolvedValueOnce(spawnResult()) // enable ok
        .mockResolvedValueOnce(spawnResult()) // prepare ok
        .mockResolvedValueOnce(spawnResult({ stdout: "11.1.1\n" })); // verify
      await ensure();
      const prepare = spawnMock.mock.calls.find((c) => c[0].args[0] === "prepare")?.[0];
      expect(prepare?.env).toMatchObject({
        HTTPS_PROXY: "http://proxy.test:3128",
        SSL_CERT_FILE: "/etc/ca.pem",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

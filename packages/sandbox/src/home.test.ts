import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { privateHomeDirs, privateHomeEnv, shellHomeEnv } from "./home.ts";
import { resetSandboxHost, setSandboxHost } from "./host.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sbx-home-test-"));
});

afterEach(() => {
  resetSandboxHost();
  rmSync(dir, { recursive: true, force: true });
});

function install(tempDir: string | undefined): void {
  setSandboxHost({
    label: "test-host",
    tempDir: () => tempDir,
    credentialEnv: { names: [], pointers: [] },
  });
}

describe("shellHomeEnv", () => {
  it("puts HOME and every XDG directory under the run's temp dir, created and private", () => {
    install(dir);
    const home = join(dir, "shell-home");
    const env = shellHomeEnv();
    expect(env).toEqual({
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CACHE_HOME: join(home, ".cache"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_RUNTIME_DIR: join(home, ".run"),
    });
    for (const path of Object.values(env)) {
      expect(statSync(path).isDirectory(), path).toBe(true);
      expect(statSync(path).mode & 0o777, path).toBe(0o700);
    }
  });

  it("uses the home it is given", () => {
    install(dir);
    const home = join(dir, "elsewhere");
    expect(shellHomeEnv(home).HOME).toBe(home);
    expect(existsSync(join(home, ".cache"))).toBe(true);
    expect(existsSync(join(dir, "shell-home"))).toBe(false);
  });

  it("falls back to one private directory per process when the host has no temp dir", () => {
    install(undefined);
    const first = shellHomeEnv().HOME ?? "";
    expect(first.startsWith(join(tmpdir(), "shell-home-"))).toBe(true);
    expect(shellHomeEnv().HOME).toBe(first);
    rmSync(first, { recursive: true, force: true });
  });

  it("needs a host", () => {
    expect(() => shellHomeEnv()).toThrow("the sandbox has no host");
  });
});

describe("privateHomeEnv", () => {
  it("points HOME, TMPDIR and the XDG directories under the home, creating nothing", () => {
    const home = join(dir, "private");
    expect(privateHomeEnv(home)).toEqual({
      HOME: home,
      TMPDIR: join(home, ".tmp"),
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CACHE_HOME: join(home, ".cache"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_RUNTIME_DIR: join(home, ".run"),
    });
    expect(existsSync(home)).toBe(false);
  });

  it("lists every directory it points at but the home itself", () => {
    const home = join(dir, "private");
    expect(privateHomeDirs(home).sort()).toEqual(
      [
        join(home, ".tmp"),
        join(home, ".config"),
        join(home, ".local", "share"),
        join(home, ".cache"),
        join(home, ".local", "state"),
        join(home, ".run"),
      ].sort(),
    );
  });
});

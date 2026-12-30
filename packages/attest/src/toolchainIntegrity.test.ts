import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  type CompromisedRelease,
  compromisedRelease,
  compromisedToolMessage,
  createToolchainIntegrity,
  parseToolVersion,
  type ToolVersionProbe,
} from "./toolchainIntegrity.ts";

/**
 * The denylist is PER-PRODUCT data and stays in the product (extraction §3.3).
 * This fixture is the action's real table, used here so the extracted machinery
 * is exercised against the data shape it must handle — not so the package owns it.
 */
const TABLE: readonly CompromisedRelease[] = [
  {
    tool: "trivy",
    versions: ["0.69.4", "0.69.5", "0.69.6"],
    advisory: "GHSA-69fq-xp46-6x23",
    guidance:
      "These builds contain an infostealer that dumps runner memory and exfiltrates it. " +
      "Pin trivy to 0.69.3 (the last clean release before the incident) or a fixed release " +
      "above 0.69.6, and re-pull from a trusted source — the compromised artifacts were " +
      "published to every official channel including GHCR, Docker Hub, deb/rpm and the " +
      "install script. Do NOT use aquasecurity/trivy-action or setup-trivy tags from the " +
      "incident window: they were repointed at the malicious commits.",
  },
];

const PRODUCT_NAME = "ArkWarden";

describe("parseToolVersion", () => {
  it("reads the version out of each tool's own format", () => {
    expect(parseToolVersion("Version: 0.69.4\nVulnerability DB:\n  Version: 2")).toBe("0.69.4");
    expect(parseToolVersion("TFLint version 0.52.0")).toBe("0.52.0");
    expect(parseToolVersion("3.2.451")).toBe("3.2.451");
    expect(parseToolVersion("Conftest: v0.56.0\nOPA: v0.68.0")).toBe("0.56.0");
  });

  it("returns null rather than guessing when there is no version", () => {
    expect(parseToolVersion("")).toBeNull();
    expect(parseToolVersion("command not found")).toBeNull();
  });
});

describe("compromisedRelease", () => {
  it("flags every malicious build named in the supplied table", () => {
    for (const v of ["0.69.4", "0.69.5", "0.69.6"]) {
      const rel = compromisedRelease("trivy", v, TABLE);
      expect(rel, `trivy ${v} must be denied`).not.toBeNull();
      expect(rel?.advisory).toBe("GHSA-69fq-xp46-6x23");
    }
  });

  it("matches EXACT versions only — never a range", () => {
    // The failure mode a range would cause: sweeping up the fixed release turns
    // a security control into an outage. The table lists exact versions and this
    // function must not widen them.
    for (const v of ["0.69.3", "0.69.7", "0.70.0", "0.55.0", "1.0.0"]) {
      expect(compromisedRelease("trivy", v, TABLE), `trivy ${v} must be allowed`).toBeNull();
    }
    // not even a lexical prefix of a denied version matches
    expect(compromisedRelease("trivy", "0.69.40", TABLE)).toBeNull();
  });

  it("matches the tool however its name is cased or suffixed, by name or by path", () => {
    for (const tool of [
      "Trivy",
      "TRIVY",
      "trivy.exe",
      "Trivy.EXE",
      "trivy.cmd",
      "/usr/local/bin/Trivy",
      "C:\\tools\\trivy.exe",
    ]) {
      expect(compromisedRelease(tool, "0.69.4", TABLE)?.tool, tool).toBe("trivy");
    }
    expect(compromisedRelease("trivy.exe.bak", "0.69.4", TABLE)).toBeNull();
    expect(compromisedRelease("mytrivy", "0.69.4", TABLE)).toBeNull();
  });

  it("is scoped to the affected tool — a shared version number is not an advisory", () => {
    expect(compromisedRelease("checkov", "0.69.4", TABLE)).toBeNull();
    expect(compromisedRelease("tflint", "0.69.4", TABLE)).toBeNull();
  });

  it("is a no-op when the version could not be detected, or the table is empty", () => {
    expect(compromisedRelease("trivy", null, TABLE)).toBeNull();
    expect(compromisedRelease("trivy", "0.69.4", [])).toBeNull();
  });
});

describe("compromisedToolMessage", () => {
  it("names the advisory, the safe version, and says the scan did not run", () => {
    const rel = TABLE[0]!;
    const msg = compromisedToolMessage(rel, "0.69.4", PRODUCT_NAME);
    expect(msg).toContain("GHSA-69fq-xp46-6x23");
    expect(msg).toContain("0.69.3");
    expect(msg).toContain("no findings were produced");
    // the tag-repointing lesson must be in the operator's face, since re-pulling
    // from a pinned action tag was itself a compromised path.
    expect(msg).toContain("trivy-action");
    // the product name is a parameter, and it appears verbatim
    expect(msg).toContain(`${PRODUCT_NAME} fails closed here`);
  });
});

describe("createToolchainIntegrity", () => {
  function gate(probe: ToolVersionProbe) {
    return createToolchainIntegrity({ probe, table: TABLE, productName: PRODUCT_NAME });
  }

  const found = (stdout: string) => ({ stdout, stderr: "", missing: false });
  const absent = { stdout: "", stderr: "", missing: true };

  it("throws fail-closed on a known-compromised release", () => {
    const integrity = gate(vi.fn<ToolVersionProbe>(() => found("Version: 0.69.4")));
    expect(() => integrity.assertToolchainIntegrity("trivy", "/repo")).toThrow(
      /refusing to run trivy 0\.69\.4/,
    );
  });

  it("is a no-op for a clean version, an absent binary, or an unparseable probe", () => {
    expect(() =>
      gate(vi.fn<ToolVersionProbe>(() => found("Version: 0.69.3"))).assertToolchainIntegrity(
        "trivy",
        "/repo",
      ),
    ).not.toThrow();
    expect(() =>
      gate(vi.fn<ToolVersionProbe>(() => absent)).assertToolchainIntegrity("trivy", "/repo"),
    ).not.toThrow();
    expect(() =>
      gate(vi.fn<ToolVersionProbe>(() => found("command not found"))).assertToolchainIntegrity(
        "trivy",
        "/repo",
      ),
    ).not.toThrow();
  });

  it.skipIf(process.platform === "win32")(
    "checks each directory when a shim picks the release there",
    () => {
      const root = mkdtempSync(join(tmpdir(), "toolchain-"));
      try {
        const shim = join(root, "trivy");
        writeFileSync(shim, '#!/bin/sh\necho "Version: $(cat .tool-version)"\n', { mode: 0o755 });
        for (const [dir, version] of [
          ["a", "0.69.3"],
          ["b", "0.69.4"],
        ] as const) {
          mkdirSync(join(root, dir));
          writeFileSync(join(root, dir, ".tool-version"), version);
        }
        // on PATH, as a shim is: one unchanged file for every directory
        vi.stubEnv("PATH", [root, process.env.PATH].join(delimiter));
        const integrity = gate((_tool, args, cwd) =>
          found(execFileSync(shim, args, { cwd, encoding: "utf8" })),
        );
        expect(() => integrity.assertToolchainIntegrity("trivy", join(root, "a"))).not.toThrow();
        expect(() => integrity.assertToolchainIntegrity("trivy", join(root, "b"))).toThrow(
          /0\.69\.4/,
        );
      } finally {
        vi.unstubAllEnvs();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("keeps the observed version when a later directory reports none", () => {
    const probe = vi
      .fn<ToolVersionProbe>()
      .mockReturnValueOnce(found("Version: 0.69.3"))
      .mockReturnValue(absent);
    const integrity = gate(probe);
    integrity.detectToolVersion("trivy", "/a");
    integrity.detectToolVersion("trivy", "/b");
    expect(integrity.probedToolVersions()).toEqual([{ tool: "trivy", version: "0.69.3" }]);
  });

  it("remembers no miss, so a tool installed after the first probe is still checked", () => {
    const probe = vi
      .fn<ToolVersionProbe>()
      .mockReturnValueOnce(absent)
      .mockReturnValue(found("Version: 0.69.4"));
    const integrity = gate(probe);
    expect(integrity.detectToolVersion("trivy", "/a")).toBeNull();
    expect(() => integrity.assertToolchainIntegrity("trivy", "/b")).toThrow(/0\.69\.4/);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("matches the advisory on the file name when a tool is called by path", () => {
    const integrity = gate(vi.fn<ToolVersionProbe>(() => found("Version: 0.69.4")));
    expect(() => integrity.assertToolchainIntegrity("/usr/local/bin/trivy", "/repo")).toThrow(
      /refusing to run/,
    );
  });

  it("reports only what it actually probed, sorted by tool name", () => {
    // provenance contract: nothing is probed retroactively and nothing is
    // fabricated for a tool that never ran.
    const probe = vi.fn<ToolVersionProbe>((tool) =>
      tool === "tflint" ? found("TFLint version 0.52.0") : found("Version: 0.69.3"),
    );
    const integrity = gate(probe);
    integrity.detectToolVersion("trivy", "/repo");
    integrity.detectToolVersion("tflint", "/repo");

    expect(integrity.probedToolVersions()).toEqual([
      { tool: "tflint", version: "0.52.0" },
      { tool: "trivy", version: "0.69.3" },
    ]);
  });

  it("keeps its record per instance, so two gates cannot affect each other", () => {
    // a second gate with a different denylist starts from a clean record.
    const first = gate(vi.fn<ToolVersionProbe>(() => found("Version: 0.69.3")));
    first.detectToolVersion("trivy", "/repo");
    const secondProbe = vi.fn<ToolVersionProbe>(() => found("Version: 0.69.4"));
    const second = gate(secondProbe);

    expect(() => second.assertToolchainIntegrity("trivy", "/repo")).toThrow();
    expect(secondProbe).toHaveBeenCalledTimes(1);
    expect(first.probedToolVersions()).toEqual([{ tool: "trivy", version: "0.69.3" }]);
  });

  it("resetToolVersionCache forgets what was recorded", () => {
    const probe = vi.fn<ToolVersionProbe>(() => found("Version: 0.69.3"));
    const integrity = gate(probe);
    integrity.detectToolVersion("trivy", "/repo");
    integrity.resetToolVersionCache();
    integrity.resetToolVersionCache();
    expect(integrity.probedToolVersions()).toEqual([]);
    integrity.detectToolVersion("trivy", "/repo");
    expect(integrity.probedToolVersions()).toEqual([{ tool: "trivy", version: "0.69.3" }]);
  });
});

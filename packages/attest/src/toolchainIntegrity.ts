/**
 * Compromised-toolchain gate.
 *
 * THE THREAT, CONCRETELY. In March 2026 the Trivy project was compromised
 * (TeamPCP): a malicious **v0.69.4** was published across GHCR, ECR Public,
 * Docker Hub, deb/rpm and `get.trivy.dev` on 19 Mar; 76 of 77 `trivy-action`
 * tags and all 7 `setup-trivy` tags were repointed at infostealer commits;
 * malicious 0.69.5 / 0.69.6 images followed on 22 Mar. The payload dumped
 * runner memory and called home. Advisory: GHSA-69fq-xp46-6x23.
 *
 * WHY A GATE AT ALL. A product that executes third-party tooling does not
 * download that toolchain — it runs whatever the customer's CI put on PATH,
 * inside the customer's runner, alongside their credentials. The registry-side
 * controls that failed in this incident are not ours to fix; what we CAN do is
 * refuse to execute a build we know is malicious. A scanner (or a test engine)
 * is the one subprocess whose output we trust, so running a known-backdoored
 * one is the worst case for an attestation product: we would be both the
 * execution vector and the notary.
 *
 * FAIL-CLOSED, NOT SKIP. Every other tool problem degrades to "skipped" (absent
 * binary, unparseable output) because a missing tool must not block a run. A
 * KNOWN-COMPROMISED tool is the opposite: continuing would mean knowingly
 * executing malware, so this throws and the run stops.
 *
 * WHAT IS GENERIC AND WHAT IS NOT. The probe/assert/cache MACHINERY is generic
 * and lives here. The DENYLIST is per-product data — one product's advisories
 * are about IaC scanners, another's about a mutation engine — so the table is
 * supplied by the caller, along with the product name that appears in the
 * failure text and the runner that actually executes `<tool> --version`.
 */

import { realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, resolve } from "node:path";

/** A published release known to be malicious. */
export interface CompromisedRelease {
  /** Binary name as invoked (matches the probe command). */
  tool: string;
  /** Exact affected versions — never a range, so a fix release can't be caught. */
  versions: readonly string[];
  /** Advisory id to name in the failure message. */
  advisory: string;
  /** Shortest safe instruction for the operator. */
  guidance: string;
}

/**
 * Runs `<tool> --version` and reports what it printed. `missing` means the
 * binary is absent from PATH (ENOENT) — a non-event, not a failure.
 *
 * A structural subset of the action's own `run()` helper, so that function is
 * assignable with no adapter.
 */
export type ToolVersionProbe = (
  tool: string,
  args: string[],
  cwd: string,
) => { stdout: string; stderr: string; missing: boolean };

/**
 * Extract a semantic version from a tool's `--version` output. Tools disagree
 * wildly on format (`Version: 0.55.0`, `TFLint version 0.52.0`, a bare
 * `3.2.0`), so take the first `x.y.z` that appears. Returns null when the output
 * carries no recognisable version. Pure.
 */
export function parseToolVersion(output: string): string | null {
  const m = /(\d+\.\d+\.\d+)/.exec(output);
  return m?.[1] ?? null;
}

/**
 * A tool's file name as the denylist compares it: no directory, lower case, and without the
 * executable suffix Windows adds. `Trivy` and `trivy.exe` run the same program as `trivy` on a
 * case-insensitive file system or on Windows, so an exact comparison would let the name decide
 * whether a known-bad release is stopped.
 */
function normalizeToolName(tool: string): string {
  const name = tool.split(/[\\/]/).pop() ?? tool;
  return name.toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, "");
}

/**
 * The advisory matching a tool+version in `table`, or null when the pair is not
 * known to be compromised. Pure — the whole decision is table-driven and
 * testable without a subprocess.
 */
export function compromisedRelease(
  tool: string,
  version: string | null,
  table: readonly CompromisedRelease[],
): CompromisedRelease | null {
  if (!version) return null;
  // compare on the file name, so a call by path (`/usr/local/bin/trivy`) is not off the list
  const name = normalizeToolName(tool);
  return (
    table.find((r) => normalizeToolName(r.tool) === name && r.versions.includes(version)) ?? null
  );
}

/** The operator-facing failure text for a compromised tool. Pure. */
export function compromisedToolMessage(
  rel: CompromisedRelease,
  version: string,
  productName: string,
): string {
  return (
    `refusing to run ${rel.tool} ${version}: this release is known-compromised (${rel.advisory}). ` +
    `${rel.guidance} ` +
    `${productName} fails closed here rather than execute a scanner it knows is backdoored — ` +
    "the scan did not run and no findings were produced."
  );
}

interface ToolchainIntegrityOptions {
  /** Executes `<tool> --version`. Pass the host's own subprocess runner. */
  probe: ToolVersionProbe;
  /** The per-product denylist. An empty table makes the gate a no-op. */
  table: readonly CompromisedRelease[];
  /** Product name for the failure text (the action passes `PRODUCT_NAME`). */
  productName: string;
}

interface ToolchainIntegrity {
  /**
   * Detect a tool's version by running `<tool> --version`. Returns null when the
   * binary is absent or prints nothing recognisable (both are non-events — the
   * caller's normal "skipped" path handles an absent tool).
   */
  detectToolVersion(tool: string, cwd: string): string | null;
  /**
   * Fail-closed gate: throws when `tool` on PATH is a known-compromised release.
   * A no-op for an absent tool, an unknown version, or any tool with no advisory —
   * this must never become a reason a clean run fails.
   */
  assertToolchainIntegrity(tool: string, cwd: string): void;
  /**
   * Every tool version probed so far, sorted by tool name — the toolchain half
   * of an evidence bundle's PROVENANCE block. These are the versions the
   * integrity gate actually observed before executing each tool, so a signed
   * bundle records the toolchain that genuinely ran: nothing is probed
   * retroactively and nothing is fabricated for a tool that never ran. `null`
   * means the tool ran a probe but printed no recognisable version.
   */
  probedToolVersions(): { tool: string; version: string | null }[];
  /** Forget the probe cache — tests only. */
  resetToolVersionCache(): void;
}

/**
 * The binary `tool` names, the way a spawn would find it: a name with a separator is taken
 * relative to `cwd`, a bare name is looked up on `PATH` (with `PATHEXT` on Windows). Returns
 * the real path and the modification and change times of the file there, or null when no
 * file is found.
 */
function toolIdentity(tool: string, cwd: string): string | null {
  const candidates: string[] = [];
  if (isAbsolute(tool) || /[\\/]/.test(tool)) {
    candidates.push(resolve(cwd, tool));
  } else {
    const exts =
      process.platform === "win32"
        ? ["", ...(process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)]
        : [""];
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      if (!dir) continue;
      for (const ext of exts) candidates.push(join(dir, tool + ext));
    }
  }
  for (const candidate of candidates) {
    try {
      const real = realpathSync.native(candidate);
      const st = statSync(real, { bigint: true });
      if (!st.isFile()) continue;
      return `${real}\0${st.mtimeNs}\0${st.ctimeNs}`;
    } catch {
      // not here; try the next
    }
  }
  return null;
}

/**
 * Build a toolchain-integrity gate.
 *
 * The probe cache is per-instance rather than module-global (the action's copy
 * used a module-level `Map`). Same behaviour for a host that builds one gate at
 * startup, and it means two gates with different denylists can coexist without
 * one poisoning the other's cache.
 */
export function createToolchainIntegrity(options: ToolchainIntegrityOptions): ToolchainIntegrity {
  // Cache: one `--version` probe per binary per gate, not per scanned root. A version is served
  // from it only while the tool still resolves to the same file: the key is the binary's real
  // path with its modification and change times, so a binary swapped after the first probe (a
  // new file renamed over it, a different one earlier on PATH, an in-place rewrite) is probed
  // again. The change time is there because `touch -r` can restore a modification time but
  // nothing short of root can set ctime. A binary the gate cannot find itself is probed every
  // time, and so is a miss (absent, or nothing recognisable), so a tool installed after the
  // first probe is still checked. A miss stays recorded for provenance.
  const probed = new Map<string, { version: string | null; identity: string | null }>();

  function detectToolVersion(tool: string, cwd: string): string | null {
    const identity = toolIdentity(tool, cwd);
    const cached = probed.get(tool);
    if (cached && cached.version !== null && identity !== null && cached.identity === identity)
      return cached.version;
    const r = options.probe(tool, ["--version"], cwd);
    const version = r.missing ? null : parseToolVersion(`${r.stdout}\n${r.stderr}`);
    probed.set(tool, { version, identity });
    return version;
  }

  return {
    detectToolVersion,
    assertToolchainIntegrity(tool: string, cwd: string): void {
      const version = detectToolVersion(tool, cwd);
      const rel = compromisedRelease(tool, version, options.table);
      if (rel && version)
        throw new Error(compromisedToolMessage(rel, version, options.productName));
    },
    probedToolVersions() {
      return [...probed.entries()]
        .map(([tool, { version }]) => ({ tool, version }))
        .sort((a, b) => a.tool.localeCompare(b.tool));
    },
    resetToolVersionCache() {
      probed.clear();
    },
  };
}

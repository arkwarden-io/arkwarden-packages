import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { delimiter, join, parse } from "node:path";
import semver from "semver";
import { errorMessage } from "./errors.ts";
import { log, quoteForLog } from "./logger.ts";

/**
 * The subprocess seam.
 *
 * `core` must not depend on `@arkwarden/sandbox` — sandbox depends on core
 * for its logger, and a cycle between them would be unbuildable. So the runner
 * is injected. The shape is a structural subset of `sandbox`'s `spawn`, so
 * passing `spawn` directly type-checks with no adapter.
 */
export type ProcessRunner = (options: {
  cmd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export type SupportedPackageManager = "npm" | "pnpm" | "yarn" | "bun";

const SUPPORTED_NAMES: readonly SupportedPackageManager[] = ["npm", "pnpm", "yarn", "bun"];

// corepack ships pnpm + yarn shims out of the box. it does not ship bun or
// npm (npm comes with node). callers fall back to the legacy npm-install-g
// path for managers outside this set.
const COREPACK_MANAGED: readonly SupportedPackageManager[] = ["pnpm", "yarn"];

export interface PackageManagerSpec {
  name: SupportedPackageManager;
  /**
   * either a concrete semver (e.g. "11.1.1") or a range (e.g. "^11.0.0").
   * `concrete` distinguishes — corepack only accepts concrete versions.
   */
  version: string;
  concrete: boolean;
  /**
   * the `+sha512.<hex>` integrity suffix of a `packageManager` field, without the
   * `+`, when the project pinned one. corepack checks the download against it, so it
   * is passed through to `corepack prepare` instead of being dropped.
   */
  integrity?: string;
  /** which package.json field this came from */
  source: "devEngines" | "packageManager";
}

interface PackageJson {
  packageManager?: string;
  devEngines?: {
    packageManager?: {
      name?: string;
      version?: string;
      onFail?: string;
    };
  };
}

function isSupported(name: string): name is SupportedPackageManager {
  return (SUPPORTED_NAMES as readonly string[]).includes(name);
}

function parsePackageManagerField(value: string): PackageManagerSpec | null {
  // npm spec form is "name@version[+integrity]" — corepack adds the integrity
  // suffix. It is not part of the semver, so it is held apart and handed back to
  // corepack, which is what checks the download against it.
  const plus = value.indexOf("+");
  const withoutHash = plus === -1 ? value : value.slice(0, plus);
  const integrity = plus === -1 ? "" : value.slice(plus + 1);
  const at = withoutHash.lastIndexOf("@");
  if (at <= 0) return null;
  const name = withoutHash.slice(0, at);
  const raw = withoutHash.slice(at + 1);
  // canonical when it is a version (`v1.2.3` and ` 1.2.3` become `1.2.3`), as written otherwise
  const version = semver.valid(raw) ?? raw;
  if (!isSupported(name)) {
    log.warning(`» unknown packageManager in package.json: ${quoteForLog(value)}`);
    return null;
  }
  return {
    name,
    version,
    concrete: semver.valid(version) !== null,
    ...(integrity ? { integrity } : {}),
    source: "packageManager",
  };
}

function parseDevEnginesField(field: unknown): PackageManagerSpec | null {
  // package.json is the PR author's, and the type used for it is only a cast: check what is read
  if (field === null || typeof field !== "object") return null;
  const { name, version: rawVersion } = field as { name?: unknown; version?: unknown };
  if (typeof name !== "string" || typeof rawVersion !== "string") {
    if (name !== undefined || rawVersion !== undefined) {
      log.warning("» devEngines.packageManager in package.json needs a string name and version");
    }
    return null;
  }
  if (!name || !rawVersion) return null;
  if (!isSupported(name)) {
    log.warning(`» unknown devEngines.packageManager.name in package.json: ${quoteForLog(name)}`);
    return null;
  }
  const trimmed = rawVersion.trim();
  const valid = semver.valid(trimmed);
  return {
    name,
    version: valid ?? trimmed,
    concrete: valid !== null,
    source: "devEngines",
  };
}

/**
 * resolve the project's intended package manager from package.json. precedence
 * matches pnpm 11+: `devEngines.packageManager` wins over `packageManager`.
 * when both are present, a concrete `packageManager` that satisfies a
 * `devEngines` range is preferred (we can pin it via corepack); otherwise
 * we warn on disagreement and stick with `devEngines`.
 */
export async function resolvePackageManagerSpec(cwd: string): Promise<PackageManagerSpec | null> {
  const pkgPath = join(cwd, "package.json");
  if (!existsSync(pkgPath)) return null;

  let pkg: PackageJson;
  try {
    const parsed: unknown = JSON.parse(await readFile(pkgPath, "utf-8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      log.warning("» package.json is not an object; ignoring it for package manager resolution");
      return null;
    }
    pkg = parsed as PackageJson;
  } catch (err) {
    log.warning(
      `» failed to parse package.json for package manager resolution: ${quoteForLog(errorMessage(err))}`,
    );
    return null;
  }

  const devField: unknown =
    pkg.devEngines !== null && typeof pkg.devEngines === "object"
      ? pkg.devEngines.packageManager
      : undefined;
  const devSpec = devField ? parseDevEnginesField(devField) : null;
  const pmField: unknown = pkg.packageManager;
  if (pmField !== undefined && typeof pmField !== "string") {
    log.warning("» packageManager in package.json is not a string; ignoring it");
  }
  const pmTrimmed = typeof pmField === "string" ? pmField.trim() : "";
  const pmSpec = pmTrimmed ? parsePackageManagerField(pmTrimmed) : null;

  if (!devSpec) return pmSpec;
  if (!pmSpec) return devSpec;

  if (devSpec.name !== pmSpec.name) {
    log.warning(
      `» devEngines.packageManager (${devSpec.name}) disagrees with packageManager (${pmSpec.name}); using devEngines per pnpm 11 precedence`,
    );
    return devSpec;
  }

  // same manager — try to land on a concrete version we can pin via corepack.
  if (devSpec.concrete) {
    if (pmSpec.concrete && devSpec.version !== pmSpec.version) {
      log.warning(
        `» devEngines.packageManager (${devSpec.version}) disagrees with packageManager (${pmSpec.version}); using devEngines per pnpm 11 precedence`,
      );
    }
    return devSpec;
  }

  if (pmSpec.concrete && semver.satisfies(pmSpec.version, devSpec.version)) {
    return pmSpec;
  }

  if (pmSpec.concrete) {
    log.warning(
      `» packageManager (${pmSpec.version}) does not satisfy devEngines range (${quoteForLog(devSpec.version)}); using devEngines`,
    );
  }
  return devSpec;
}

interface CorepackResult {
  exitCode: number;
  stderr: string;
}

// corepack downloads the package manager, so behind a proxy or a private CA it needs the
// same settings the host has. names only, never a verification switch.
const PROXY_ENV_NAMES = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
] as const;

function proxyEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PROXY_ENV_NAMES) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

// package managers read settings files in the working directory and every directory above
// it, and some of those settings name a program to run. these host-side calls take none:
// they start at the file system root and ignore project files.
function hostToolOptions(): { cwd: string; env: Record<string, string> } {
  return {
    cwd: parse(process.cwd()).root,
    env: {
      ...proxyEnvironment(),
      PATH: process.env.PATH || "",
      // corepack keeps the activated version under HOME
      HOME: process.env.HOME || "",
      COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
      COREPACK_ENABLE_PROJECT_SPEC: "0",
      COREPACK_ENV_FILE: "0",
      YARN_IGNORE_PATH: "1",
    },
  };
}

async function runCorepack(run: ProcessRunner, args: string[]): Promise<CorepackResult> {
  const result = await run({
    cmd: "corepack",
    args,
    ...hostToolOptions(),
    // corepack's progress output goes through the host's logger, not to the process's
    // own streams; a failure's stderr is returned and reported by the caller
    onStdout: (chunk) => log.debug(chunk.trimEnd()),
    onStderr: (chunk) => log.debug(chunk.trimEnd()),
  });
  return { exitCode: result.exitCode, stderr: result.stderr };
}

function stderrForLog(stderr: string): string {
  const text = stderr.trim();
  return text ? quoteForLog(text) : "(empty)";
}

async function currentVersion(
  run: ProcessRunner,
  name: SupportedPackageManager,
): Promise<string | null> {
  const result = await run({
    cmd: name,
    args: ["--version"],
    ...hostToolOptions(),
  });
  if (result.exitCode !== 0) return null;
  return result.stdout.trim();
}

/** the per-run directory the corepack shim is installed into. deliberately
 * NOT the node bin dir: that's npm's `-g` target, and a corepack shim sitting
 * there makes a customer setup script's `npm i -g pnpm` abort with EEXIST
 * (npm refuses to clobber a binary it doesn't own). lives under the run
 * tmpdir so it's cleaned up with everything else. */
export function packageManagerBinDir(tmpdir: string): string {
  return join(tmpdir, "pm-bin");
}

export interface EnsurePackageManagerParams {
  spec: PackageManagerSpec;
  /** directory to install the corepack shim into (see `packageManagerBinDir`).
   * prepended to PATH so the pinned binary resolves by name. */
  binDir: string;
  /** the subprocess runner — pass `spawn` from `@arkwarden/sandbox`. */
  run: ProcessRunner;
}

/**
 * ensure the requested package manager is on PATH at the declared version,
 * provisioning via corepack when applicable. returns true if PATH now
 * resolves to that version, false if we couldn't pin it (in which case
 * the caller should treat PATH as untrusted and may fall back to its
 * legacy install path).
 *
 * the corepack shim is installed into `params.binDir` (prepended to PATH),
 * not the node bin dir, so a later `npm i -g pnpm` in a setup hook can't
 * collide with it. our dir wins the PATH lookup, so the pinned version is
 * also what resolves even if that `npm i -g` succeeds into the node bin dir.
 *
 * never throws: network failure, missing corepack, range-only versions —
 * all degrade to "log warning, return false". the existing PATH binary
 * still works; we just don't get our version guarantee.
 */
export async function ensurePackageManager(params: EnsurePackageManagerParams): Promise<boolean> {
  const spec = params.spec;
  const run = params.run;
  if (spec.name === "npm") return true;

  if (!(COREPACK_MANAGED as readonly string[]).includes(spec.name)) {
    return false;
  }

  if (!spec.concrete) {
    log.warning(
      `» ${spec.name} ${spec.source} version is a range (${quoteForLog(spec.version)}); corepack requires a concrete pin. leaving PATH unchanged.`,
    );
    return false;
  }

  // a pinned hash is checked by corepack when it downloads; a binary that is already on
  // PATH at the right version never went through that check, so it does not count
  const existing = spec.integrity ? null : await currentVersion(run, spec.name);
  if (existing === spec.version) {
    log.info(`» ${spec.name}@${spec.version} already active`);
    return true;
  }

  log.info(
    `» corepack prepare ${spec.name}@${spec.version} --activate (shim dir: ${params.binDir})`,
  );

  await mkdir(params.binDir, { recursive: true });
  const enable = await runCorepack(run, [
    "enable",
    "--install-directory",
    params.binDir,
    spec.name,
  ]);
  if (enable.exitCode !== 0) {
    log.warning(
      `» corepack enable failed (exit ${enable.exitCode}); leaving ${spec.name} from PATH. stderr: ${stderrForLog(enable.stderr)}`,
    );
    return false;
  }

  const target = `${spec.name}@${spec.version}${spec.integrity ? `+${spec.integrity}` : ""}`;
  const prepare = await runCorepack(run, ["prepare", target, "--activate"]);
  if (prepare.exitCode !== 0) {
    log.warning(
      `» corepack prepare ${quoteForLog(target)} failed (exit ${prepare.exitCode}); leaving ${spec.name} from PATH. stderr: ${stderrForLog(prepare.stderr)}`,
    );
    return false;
  }

  // shim dir first so `pnpm` resolves to the pinned binary and shadows any
  // `pnpm` a later `npm i -g pnpm` drops into the node bin dir. only once the pin
  // is prepared, and put back if the version is not the one asked for.
  const previousPath = process.env.PATH;
  process.env.PATH = `${params.binDir}${delimiter}${previousPath ?? ""}`;

  const after = await currentVersion(run, spec.name);
  if (after !== spec.version) {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    log.warning(
      `» corepack activated ${spec.name}@${spec.version} but PATH resolves to ${after ?? "(missing)"}; leaving PATH unchanged`,
    );
    return false;
  }

  return true;
}

/**
 * The path-decision half of the write-time gates, emitted as source text that
 * both agent runtimes embed into the standalone scripts they drop in the run
 * tmpdir (see src/agents/claudePretoolGate.ts and
 * src/agents/opencodePlugin.ts).
 *
 * It lives in one place because the two runtimes previously derived their base
 * directory differently (the hook payload's `cwd` vs `process.cwd()`), which
 * would silently misalign every glob the moment one of them changed. Sharing
 * the source keeps a single definition of "is this write allowed", and keeps it
 * aligned with the push-time gates in src/mcp/guardrails.ts that re-check
 * the same globs.
 *
 * The emitted code is dependency-free (node builtins only) because the scripts
 * run outside the bundle, with no module resolution available to them.
 */

import { globToRegex } from "./glob.ts";
import {
  denyMatchesGlob,
  matchesAnyGlob,
  normalizeRelativePath,
  realpathDeepest,
} from "./pathMatch.ts";

/**
 * Shared helper source. Defines `refuseWrite(policy, rawPath, root)` returning
 * a refusal string or null, plus the primitives it needs. Callers supply their
 * own `targetPathOf` because the two runtimes name tool arguments differently.
 */
export const WRITE_GATE_HELPERS_SOURCE = `
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import * as writePolicyFs from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

// embedded verbatim from globToRegex in @arkwarden/sandbox/glob via
// Function.prototype.toString, so these gates and the push-time guardrails
// share one definition of glob membership rather than a copy that can drift.
// The function is a self-contained named declaration, which is what keeps this
// valid through esbuild bundling and minification.
const globToRegex = ${globToRegex.toString()};

// the path handling around the compiler is embedded the same way, from pathMatch.ts, so the
// gate and the push-time guardrails normalise, fold case and resolve symlinks with the same
// code. Each is self-contained: the glob compiler and the file system arrive as arguments.
const normalizeRelativePath = ${normalizeRelativePath.toString()};
const matchesAnyGlob = ${matchesAnyGlob.toString()};
const denyMatchesGlob = ${denyMatchesGlob.toString()};
const realpathDeepest = ${realpathDeepest.toString()};

const realpathOps = {
  resolve,
  dirname,
  basename,
  join,
  realpathNative: realpathSync.native,
  lstat: lstatSync,
};

function isGlobList(globs) {
  return Array.isArray(globs) && globs.every((g) => typeof g === "string");
}

function matchesAny(path, globs) {
  return matchesAnyGlob(path, globs, globToRegex);
}

/**
 * Deny-list membership. Matches case-insensitively IN ADDITION to exactly:
 * macOS and Windows resolve \`PROD/main.tf\` and \`prod/main.tf\` to the same
 * file, so a case variant must not slip past protected_paths. The allow-list
 * deliberately stays case-sensitive — failing closed there is an inconvenience,
 * whereas failing open on a deny-list is a security hole.
 */
function denyMatches(path, globs) {
  return denyMatchesGlob(path, globs, globToRegex);
}

/**
 * Resolve to a real path, following symlinks on the deepest EXISTING ancestor.
 * resolve() alone is purely lexical, so a symlink planted inside the checkout
 * ("link" -> "../outside") would produce a repo-relative path that passes every
 * glob while the write itself lands outside the work tree — where the push-time
 * guardrails can never see it, because \`git diff\` does not report it.
 *
 * The NATIVE realpath, because the JS one only follows symlinks: on Windows it
 * leaves an 8.3 short name (\`PRODUC~1\`) and the caller's letter case as typed,
 * so \`PRODUC~1/main.tf\` would reach the globs as a path no protected glob names
 * while the write lands in \`production/\`. Every existence probe of the walk
 * goes through this one call, so the ENOENT fallback sees the same resolver.
 *
 * The walk itself is realpathDeepest from pathMatch.ts, which resolveWithinCwd
 * (the push-time and tool-side check) uses too: null is a component that exists
 * and cannot be resolved, which must be refused rather than treated as a tail
 * that is not created yet.
 */
function realDeepest(p) {
  return realpathDeepest(p, realpathOps);
}

/** how this platform splits a path into components (Windows also accepts a backslash). */
const SEPARATOR = sep === "/" ? "/" : /[\\\\/]+/;

/**
 * The real path an OS open of rawPath reaches when the path has a ".." in it.
 * resolve() folds a ".." against the PREVIOUS NAME, but the kernel applies it to the
 * directory the earlier components led to: with dirlink -> ../outside/dir, the path
 * dirlink/../x.tf is outside/x.tf on disk and x.tf to resolve(). So each ".." here
 * climbs out of the REAL directory reached so far. Null when a component exists and
 * cannot be resolved.
 */
function realWithDotDot(rawPath, realRoot) {
  const start = isAbsolute(rawPath) ? parse(rawPath).root : realRoot;
  let current = start;
  for (const part of (isAbsolute(rawPath) ? rawPath.slice(start.length) : rawPath).split(SEPARATOR)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      const real = realDeepest(current);
      if (real === null) return null;
      current = dirname(real);
    } else {
      current = join(current, part);
    }
  }
  return realDeepest(current);
}

/**
 * Repo-root-relative POSIX path, matching what \`git diff --name-only\` yields
 * for the push-time gates, or null when the write escapes the workspace (or
 * passes through a component that exists but cannot be resolved).
 *
 * The base is the REPO ROOT, never the process cwd: main.ts chdir()s into the
 * \`cwd\` input for monorepo subdirectories, and the push-time globs are always
 * repo-root-relative, so resolving against cwd would misalign every glob in
 * exactly the runs that configure one.
 */
function repoRelativePath(rawPath, root) {
  const realRoot = realDeepest(root);
  if (realRoot === null) return null;
  const absolute = isAbsolute(rawPath) ? rawPath : resolve(realRoot, rawPath);
  const realTarget = realDeepest(absolute);
  if (realTarget === null) return null;
  // a ".." after a symlink means the lexical path above and the one the write
  // reaches are different files, and the globs were checked against the wrong one:
  // refuse unless both readings agree
  if (rawPath.split(SEPARATOR).includes("..") && realWithDotDot(rawPath, realRoot) !== realTarget) {
    return null;
  }
  const rel = normalizeRelativePath(relative(realRoot, realTarget));
  if (rel === null || rel === "" || rel === ".." || rel.startsWith("../")) return null;
  // on Windows, path.relative returns an ABSOLUTE path when the two roots
  // differ (another drive letter, or a UNC share). Such a path must be a
  // refusal, not something that happens to match \`**/*.tf\`.
  if (isAbsolute(rel) || rel.startsWith("//")) return null;
  return rel;
}

/** True when the existing file at realRoot/rel has more than one link (false for one not created yet). */
function hasSecondLink(realRoot, rel) {
  try {
    const entry = lstatSync(join(realRoot, rel));
    return entry.isFile() && entry.nlink > 1;
  } catch {
    return false;
  }
}

/**
 * Refusal string when the write must be blocked, or null to allow. Deny-lists
 * are checked BEFORE the allow-list: a .tf file inside protected_paths matches
 * the allow-list too, and must still be refused. A policy whose arrays are
 * missing or malformed fails CLOSED — an unusable policy must not silently
 * become a pass.
 */
function refuseWrite(policy, rawPath, root) {
  // readWritePolicy returns this marker for a policy file that exists and cannot be read
  if (policy && policy.unreadable === true) {
    return "write blocked (protected-paths guardrail): the write policy file exists but cannot be read or parsed, so no write can be checked. No write is allowed until the policy is fixed.";
  }
  // No Terraform file needs a newline, a NUL or another control character in its
  // name, and each is a way to make a path read differently to the matcher, to
  // git's quoted output and to the file system. Refuse rather than interpret.
  if (typeof rawPath !== "string" || /[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]/.test(rawPath)) {
    return "write blocked (protected-paths guardrail): the path is not a string or contains a control character, which no Terraform file name needs. Use a plain file name.";
  }
  const rel = repoRelativePath(rawPath, root);
  if (rel === null) {
    return "write blocked (protected-paths guardrail): '" + rawPath +
      "' resolves outside the repository workspace. Write only inside the checkout.";
  }
  // A deny-list that is not a list of globs cannot be checked, and reading it
  // as empty would turn an unusable policy into a pass.
  if (!isGlobList(policy.protected)) {
    return "write blocked (protected-paths guardrail): '" + rel +
      "' cannot be checked because the write policy's protected_paths list is malformed. No write is allowed until the policy is fixed.";
  }
  if (!isGlobList(policy.vendored)) {
    return "write blocked (read-only module guardrail): '" + rel +
      "' cannot be checked because the write policy's vendored-module list is malformed. No write is allowed until the policy is fixed.";
  }
  if (denyMatches(rel, policy.protected)) {
    return "write blocked (protected-paths guardrail): '" + rel +
      "' matches the protected_paths globs [" + (policy.protected || []).join(", ") +
      "], which are marked never-auto-modify. Leave this file for a human and fix the concern elsewhere.";
  }
  if (denyMatches(rel, policy.vendored)) {
    return "write blocked (read-only module guardrail): '" + rel +
      "' is FETCHED module code under the local module cache, which is read-only. " +
      "Fix a module-internal concern at the CALL SITE via the module's inputs, never by editing the vendored copy.";
  }
  // A hardlink made inside the workspace is another name for the same inode, so a name the globs
  // allow could be a protected file; the name cannot tell, so a file with a second link is refused.
  if (hasSecondLink(realDeepest(root), rel)) {
    return "write blocked (protected-paths guardrail): '" + rel +
      "' has more than one hard link, so it may be another name for a protected file. " +
      "Write to a file with a single link.";
  }
  if (!isGlobList(policy.allowed) || !matchesAny(rel, policy.allowed)) {
    // The refusal message must be buildable from a MALFORMED allow-list too: a
    // string here (\`"allowed": "**/*.tf"\`) has no .join, a null element throws
    // inside globToRegex, and a throw inside the hook is the one outcome that is
    // neither a refusal nor an allow.
    const allowed = isGlobList(policy.allowed) ? policy.allowed : [];
    return "write blocked (Terraform-only guardrail): '" + rel +
      "' is outside the allowed paths [" + allowed.join(", ") +
      "]. " + policy.mode + " must only touch Terraform files — keep the change to those.";
  }
  return null;
}

/** the policy as the gates read a file that is there but cannot be trusted: refuse every write. */
const UNREADABLE_POLICY = { mode: "unreadable", root: "/", unreadable: true };

/**
 * Read the policy, which the host publishes IN PLACE into a file it created before any shell
 * started (publishWritePolicy). So the path must be a regular file with a single link; a
 * symlink, a directory, a hardlink or a FIFO there is tampering and refuses every write, same
 * as a file that cannot be parsed. The path is checked with lstat BEFORE it is opened, so a
 * FIFO is never opened for a read that would block until the hook times out (the CLI treats a
 * timed-out hook as a non-blocking error and lets the write through), and the descriptor is
 * checked again after the open, opened without blocking and without following a link, in case
 * the path was swapped between the two. A missing file is not refused: nothing is published yet.
 */
function readWritePolicy(policyPath) {
  let fd = null;
  try {
    const entry = lstatSync(policyPath);
    if (!entry.isFile() || entry.nlink !== 1) return UNREADABLE_POLICY;
    const fs = writePolicyFs;
    fd = fs.openSync(
      policyPath,
      fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0),
    );
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1) return UNREADABLE_POLICY;
    const parsed = JSON.parse(readFileSync(fd, "utf8"));
    // an absent/empty mode is the "no guarded mode selected" signal — the
    // policy file exists for the whole run but only restricts once a guarded
    // mode is chosen, mirroring the push-time gates' isGuardedMode() no-op.
    if (!parsed || typeof parsed.mode !== "string" || parsed.mode === "") return null;
    // a mode with no usable root is a restriction that cannot be anchored: refuse every write,
    // as for any other policy that cannot be trusted, rather than reading it as "no restriction"
    if (typeof parsed.root !== "string" || parsed.root === "") return UNREADABLE_POLICY;
    return parsed;
  } catch (err) {
    // no policy published yet: the push-time guardrails remain the fail-closed
    // backstop, so allowing here cannot let a bad change reach a PR — it only
    // defers the refusal to push time.
    if (err && err.code === "ENOENT") return null;
    // a file that is there but cannot be read or parsed is not "no policy": the publish
    // overwrites in place, so a reader can land on an empty or half-written file, and a
    // corrupt one may mean something else wrote it. refuse every write, as a malformed list does.
    return UNREADABLE_POLICY;
  } finally {
    if (fd !== null) writePolicyFs.closeSync(fd);
  }
}
`;

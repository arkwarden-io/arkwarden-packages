/**
 * The write-time path policy: the shape the standalone gate scripts read, and
 * the mechanism that publishes it.
 *
 * WHY A FILE, NOT A CONSTANT. The gate scripts are written to the run tmpdir
 * BEFORE the agent launches, but the host may narrow the policy DURING the run
 * (selecting a mode mid-run, for example). The gates re-read this file on every
 * tool call, so a policy change is picked up without restarting the agent.
 *
 * WHAT THIS PACKAGE OWNS. The record shape, where it lives, and the in-place
 * publish. It does NOT own what goes in it: which globs a product allows is
 * product policy, so the caller builds the record and hands it over. The
 * filename is a parameter for the same reason — it is branded, and two products
 * sharing a tmpdir must not fight over one name.
 */

import { closeSync, constants, fstatSync, ftruncateSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@arkwarden/core/errors";
import { log } from "@arkwarden/core/logger";
import { validateGlob } from "./glob.ts";

/**
 * What the gate scripts read.
 *
 * Deliberately a flat, dependency-free shape: the gates are plain `.mjs` with no
 * imports, so anything richer would have to be re-modelled on the other side.
 */
export interface WritePolicy {
  /** the guarded mode in force — surfaced in the refusal so the model can reason about it. */
  mode: string;
  /**
   * The repo root every glob is resolved against. Carried in the policy rather
   * than derived inside the gates because a host may `chdir()` into a
   * subdirectory for monorepo layouts, so neither gate's own process cwd is a
   * safe base — and the globs are always repo-root-relative.
   */
  root: string;
  /** globs a write MUST match (the allow-list). */
  allowed: string[];
  /** globs a write must NOT match (the deny-list). */
  protected: string[];
  /** fetched/vendored module code, which is read-only by contract. */
  vendored: string[];
}

/** Where the policy lives for a given run. */
export function writePolicyPath(tmpdir: string, filename: string): string {
  return join(tmpdir, filename);
}

type PublishWritePolicyParams = {
  tmpdir: string;
  filename: string;
  /**
   * Derives the record to publish; `null` publishes the "no restriction" form.
   *
   * A THUNK, not a value, and that matters: deriving the policy can itself fail
   * (resolving a repo root, reading run state), and this is called from a hot
   * path that must never abort a run. Taking the builder lazily puts the
   * caller's derivation inside the same try/catch as the write, so a failure on
   * either side degrades identically (see `publishWritePolicy`).
   */
  buildPolicy: () => WritePolicy | null;
};

/**
 * Warn about a glob this dialect would match literally (`{a,b}`, `[ab]`, `!x`, `prod/`).
 * The lists come from a product's configuration, and a pattern that matches nothing is
 * silent on a protected list: it fails open. The policy is still published as given, since
 * the matcher's behaviour is pinned and a warning must not change what the gates enforce.
 */
function warnOnUnsupportedGlobs(policy: WritePolicy): void {
  const lists = [
    ["allowed", policy.allowed],
    ["protected", policy.protected],
    ["vendored", policy.vendored],
  ] as const;
  for (const [name, globs] of lists) {
    if (!Array.isArray(globs)) continue;
    for (const glob of globs) {
      if (typeof glob !== "string") continue;
      const reason = validateGlob(glob);
      if (reason !== null) {
        log.warning(
          `the ${name} path glob \`${glob}\` ${reason}; it is matched literally, so it may not cover what you meant`,
        );
      }
    }
  }
}

/** What the file holds while no guarded mode is selected: an absent mode means "no restriction". */
const NO_RESTRICTION = JSON.stringify({ mode: "" });

/** Content no gate can parse, which they answer by refusing every write. */
const REFUSE_EVERYTHING = "unpublished";

const POLICY_FILE_MODE = 0o644;

/**
 * Write `content` into the file at `path`, in place.
 *
 * The policy sits in a directory a sandboxed shell can write to, and a shell launched before a
 * publish holds the file as a read-only mount. Renaming a new file over it would detach that
 * mount in their namespaces and leave the new file writable there, and any staging name a
 * rename needs is one the shell can occupy ahead of time. So the file is opened by its own name:
 *
 * - without following a link (`O_NOFOLLOW`, a planted symlink fails the open) and without
 *   blocking (`O_NONBLOCK`, a FIFO planted there would otherwise stall the open for ever);
 * - then checked THROUGH THE DESCRIPTOR to be a regular file with a single link (a hardlink
 *   shares an inode with a path the shell can still write), before anything is truncated;
 * - a missing file is created exclusively.
 *
 * A reader that lands between the truncate and the write sees an empty file, which the gates
 * refuse as unreadable (fail closed), never as "no restriction".
 */
function writeInPlace(path: string, content: string): void {
  // absent on Windows, where the readers' own lstat check is what refuses a link
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | noFollow);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    fd = openSync(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
      POLICY_FILE_MODE,
    );
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new Error(`${path} is not a regular file; refusing to write it`);
    if (info.nlink > 1) throw new Error(`${path} has more than one link; refusing to write it`);
    ftruncateSync(fd, 0);
    writeFileSync(fd, content, "utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * Create the policy file, holding the no-restriction record, BEFORE any sandboxed command runs.
 *
 * Every shell launch can then seal it read-only: a path that is a mount point cannot be
 * unlinked, renamed over or swapped for a link from inside. Without it the file does not exist
 * when the first shell starts, and a long-lived (`background`) shell, which has no timeout,
 * keeps the name writable. Later publishes fill the same file in place.
 *
 * Unlike `publishWritePolicy` this THROWS: it runs once at setup, where a name that already
 * exists as anything but a plain, singly linked file means the run cannot be trusted to enforce
 * the policy. An existing plain file is reset to the no-restriction record, keeping its inode.
 */
export function seedWritePolicy(tmpdir: string, filename: string): void {
  writeInPlace(writePolicyPath(tmpdir, filename), NO_RESTRICTION);
}

/**
 * Publish (or clear) the policy for the gates to read.
 *
 * Written IN PLACE into the file `seedWritePolicy` created before any shell started (see
 * `writeInPlace` for what is checked), never through a staging file and a rename. Clearing
 * publishes the no-restriction record rather than deleting the file, which would unseal it.
 * A reader never sees a stale or torn policy as a permissive one: the bytes between a truncate
 * and the write are an unparseable file, which the gates refuse.
 *
 * BEST-EFFORT BY DESIGN, and this is a security-relevant choice. Write-time gating is a
 * defence-in-depth layer in FRONT of the caller's authoritative push-time gates; a failure to
 * publish must not abort a run that those gates would block correctly a few steps later. So it
 * is logged, never thrown — at `warning` level, because a silent failure disables write-time
 * enforcement for the whole run and the operator should see that a layer went missing.
 *
 * Callers MUST therefore keep a fail-closed check downstream. This function degrading to "no
 * policy published" is only safe because something else still refuses.
 *
 * One failure is not left to that: a restriction that could not be published while an earlier
 * record is on disk, which includes a builder that throws (the policy cannot be derived, so it
 * cannot be shown to be "none"). The earlier record may be the permissive "no mode" one, and
 * leaving it in force would switch write-time enforcement off at exactly the moment a mode was
 * chosen. So the file is overwritten in place with content the gates cannot parse, which they
 * read as "refuse every write", until a later publish succeeds. A path that is not a plain file
 * at all is refused by the gates as it stands.
 */
export function publishWritePolicy(params: PublishWritePolicyParams): void {
  // everything, including resolving the path, sits inside the try: this is
  // called from a hot path and must never be able to fail a run. A caller
  // without a usable tmpdir degrades to "no policy published", which the gates
  // read as "no restriction".
  // until the builder has answered, the caller may be about to restrict: a builder that throws is
  // treated as a restriction that could not be derived, never as "no restriction"
  let restricts = true;
  let target: string | undefined;
  try {
    target = writePolicyPath(params.tmpdir, params.filename);
    const policy = params.buildPolicy();
    if (policy) warnOnUnsupportedGlobs(policy);
    restricts = Boolean(policy);
    // serialised BEFORE the file is opened, so a record that cannot be serialised never
    // truncates the one in force. An absent `mode` is the "no restriction" signal.
    writeInPlace(target, policy ? JSON.stringify(policy) : NO_RESTRICTION);
  } catch (err) {
    if (restricts && target && refuseEveryWrite(target)) {
      log.warning(
        `could not publish the write policy — every native write is refused until one is published ` +
          `(push-time guardrails still apply): ${errorMessage(err)}`,
      );
      return;
    }
    log.warning(
      `could not publish the write policy — write-time path enforcement is disabled for this run ` +
        `(push-time guardrails still apply): ${errorMessage(err)}`,
    );
  }
}

/** Overwrite the policy file in place with content the gates cannot parse. True when it is in place. */
function refuseEveryWrite(target: string): boolean {
  try {
    writeInPlace(target, REFUSE_EVERYTHING);
    return true;
  } catch {
    return false;
  }
}

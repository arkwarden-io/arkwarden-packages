/**
 * The write-time path policy: the shape the standalone gate scripts read, and
 * the mechanism that publishes it.
 *
 * WHY A FILE, NOT A CONSTANT. The gate scripts are written to the run tmpdir
 * BEFORE the agent launches, but the host may narrow the policy DURING the run
 * (selecting a mode mid-run, for example). The gates re-read this file on every
 * tool call, so a policy change is picked up without restarting the agent.
 *
 * WHAT THIS PACKAGE OWNS. The record shape, where it lives, and the atomic
 * publish. It does NOT own what goes in it: which globs a product allows is
 * product policy, so the caller builds the record and hands it over. The
 * filename is a parameter for the same reason — it is branded, and two products
 * sharing a tmpdir must not fight over one name.
 */

import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@infraweaver-io/core/errors";
import { log } from "@infraweaver-io/core/logger";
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
   * either side degrades identically to "no policy published".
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

/**
 * Publish (or clear) the policy for the gates to read.
 *
 * Written via a temp file + `rename` so a gate reading concurrently sees either
 * the old policy or the new one, never a half-written file — `rename` is atomic
 * within a filesystem, and the temp file is created in the same tmpdir.
 *
 * BEST-EFFORT BY DESIGN, and this is a security-relevant choice. Write-time
 * gating is a defence-in-depth layer in FRONT of the caller's authoritative
 * push-time gates; a failure to publish must not abort a run that those gates
 * would block correctly a few steps later. So it is logged, never thrown — at
 * `warning` level, because a silent failure disables write-time enforcement for
 * the whole run and the operator should see that a layer went missing.
 *
 * Callers MUST therefore keep a fail-closed check downstream. This function
 * degrading to "no policy published" is only safe because something else still
 * refuses.
 */
export function publishWritePolicy(params: PublishWritePolicyParams): void {
  // everything, including resolving the path, sits inside the try: this is
  // called from a hot path and must never be able to fail a run. A caller
  // without a usable tmpdir degrades to "no policy published", which the gates
  // read as "no restriction".
  try {
    const policy = params.buildPolicy();
    if (policy) warnOnUnsupportedGlobs(policy);
    const target = writePolicyPath(params.tmpdir, params.filename);
    const staging = `${target}.${process.pid}.tmp`;
    // an absent `mode` is the "no restriction" signal the gates already handle,
    // so clearing is publishing a record with no mode rather than deleting the
    // file (which would race with a concurrent read).
    // the staging name is predictable and the tmpdir can be the agent's, so clear whatever
    // sits there (a link is removed, not followed) and create it exclusively
    rmSync(staging, { force: true });
    writeFileSync(staging, JSON.stringify(policy ?? { mode: "" }), {
      encoding: "utf8",
      flag: "wx",
    });
    renameSync(staging, target);
  } catch (err) {
    log.warning(
      `could not publish the write policy — write-time path enforcement is disabled for this run ` +
        `(push-time guardrails still apply): ${errorMessage(err)}`,
    );
  }
}

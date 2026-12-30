/**
 * The host's own `git`, run with no user or system configuration and none of the programs a
 * repository's configuration can name.
 *
 * A bare `$("git", ...)` reads `~/.gitconfig`, `$XDG_CONFIG_HOME/git/config` and the system
 * file. Any of them can run a program (`core.fsmonitor`, `core.pager`, `alias.*`,
 * `gpg.program`, a `filter.*` driver such as the `lfs` one a runner image registers) or move a
 * remote (`url.<base>.insteadOf`), and a program that runs there runs in the host's own process
 * tree, outside the sandbox, with the run's secrets. Every git started here ignores those files.
 *
 * What the repository's own `.git/config` can name is closed off the same way. An earlier step
 * that ran the checkout's code (a hook manager's install, a `prepare` script) can leave
 * `core.hooksPath` or `core.fsmonitor` pointing at a program the pull request controls, and git
 * would start it in the host's PID namespace, where `/proc/<pid>/environ` holds the run's
 * secrets. So every git here turns hooks off and pins the program-naming keys
 * (`GIT_PROGRAM_PINS` in `shell.ts`) on the command-line scope, which wins over the repository
 * file, and speaks only https (`GIT_TRANSPORT_ENV`).
 *
 * Some keys name the program in their own subsection, so no fixed list can pin them: the
 * `hook.<name>.command` git 2.54 runs whatever `core.hooksPath` says (switched off with
 * `hook.<name>.enabled=false`), the `filter.<name>.clean|smudge|process` a `.gitattributes` line selects (run by add, checkout,
 * status, diff), `diff.<name>.textconv|command` and `merge.<name>.driver`. Those are found in
 * the repository's configuration (and what it includes) before each call, and each one found is
 * replaced on the command-line scope with a harmless value; `diff`, `log` and `show` also run
 * with `--no-ext-diff --no-textconv`. What this does not cover: a program named by a key that is
 * not in these families (an alias is only reached by name, which a caller that lets an agent
 * pick the subcommand must refuse), and a repository whose configuration changes between the
 * read and the call.
 *
 * `safe.directory` is the one setting such a call still needs, for a checkout owned by another
 * user (a container job). `actions/checkout` records it in the global file, which is ignored,
 * so it is given the way git trusts: on the command line, here as `GIT_CONFIG_COUNT` entries.
 *
 * Relation to the rest of the package: `GIT_PROGRAM_PINS` and `GIT_CONFIG_ISOLATION_ENV` in
 * `shell.ts` are the shared lists this module builds on; `shell.ts`'s own `gitExec` predates
 * this one and neutralises neither the per-name drivers nor the transports. `@arkwarden/ci`'s
 * `gitAuth` is the authenticated fetch and push, with its own pins for a call that holds a
 * token. The runner's own `git rev-parse`, outside the sandbox, uses `isolatedGitEnv()`.
 *
 * Parameters that replaced product bindings: the git program is the host's (`createGitExec`'s
 * `program`), resolved at each call, so the host decides how a program is found without
 * trusting `PATH`.
 */
import { execFileSync } from "node:child_process";
import { filterEnv } from "@arkwarden/core/secrets";
import {
  $,
  $async,
  configHooksOff,
  GIT_CONFIG_HOOK_KEYS,
  GIT_CONFIG_ISOLATION_ENV,
  GIT_PROGRAM_PINS,
  gitRepositoriesEntered,
  unreadConfig,
} from "./shell.ts";

/** `GIT_CONFIG_ISOLATION_ENV`'s value for `name`: one list of what isolates git, not two. */
function isolation(name: string): string {
  const value = GIT_CONFIG_ISOLATION_ENV[name];
  if (value === undefined) throw new Error(`GIT_CONFIG_ISOLATION_ENV has no ${name}`);
  return value;
}

/**
 * Environment that makes git read neither the user's nor the system's configuration, nor any
 * handed down through `GIT_CONFIG_PARAMETERS`. `GIT_CONFIG_COUNT` is set by `isolatedGitEnv`,
 * which replaces any count an earlier step exported.
 */
export const GIT_ISOLATION_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_CONFIG_GLOBAL: isolation("GIT_CONFIG_GLOBAL"),
  GIT_CONFIG_NOSYSTEM: isolation("GIT_CONFIG_NOSYSTEM"),
  GIT_CONFIG_PARAMETERS: isolation("GIT_CONFIG_PARAMETERS"),
});

/**
 * Keys that make git start a program, as `key: value` for the command-line scope: hooks off,
 * `diff.external` off, then `GIT_PROGRAM_PINS` (fsmonitor, ssh command, credential helper,
 * signing programs, editors, pager), which is a flat `-c key=value` argv list.
 */
export const GIT_PROGRAM_CONFIG: Readonly<Record<string, string>> = Object.freeze({
  "core.hooksPath": "/dev/null",
  // `diff.external` runs for every diff unless `--no-ext-diff` is given (this module's diff,
  // log and show give it; this covers the other commands that diff, which then fail instead)
  "diff.external": "",
  ...Object.fromEntries(
    GIT_PROGRAM_PINS.filter((arg) => arg !== "-c").map((pin) => {
      const at = pin.indexOf("=");
      return [pin.slice(0, at), pin.slice(at + 1)];
    }),
  ),
});

/**
 * Transport and proxy limits for the host's own git: https only (no `file`, `ext`, `ssh` or
 * `git` remote can be reached through a planted URL), and no `core.gitProxy` program, which a
 * `-c` value cannot override because git keeps the first one it reads.
 */
export const GIT_TRANSPORT_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_ALLOW_PROTOCOL: "https",
  GIT_PROXY_COMMAND: "",
});

/** the repository keys that name a program in a subsection of their own, config hooks included */
const DRIVER_KEYS = `^(filter|diff|merge)\\..+\\.(clean|smudge|process|textconv|command|driver)$|${GIT_CONFIG_HOOK_KEYS}`;

/** what each driver key is replaced with: a filter or textconv that passes content through, nothing to run otherwise */
const NEUTRAL_DRIVER_VALUE: Readonly<Record<string, string>> = {
  clean: "cat",
  smudge: "cat",
  textconv: "cat",
  process: "",
  command: "",
  driver: "",
};

/** `repositoryDriverConfig`, run with the git program `git`. */
function driverConfig(
  git: string,
  cwd: string | undefined,
  env: Record<string, string> | undefined,
  args: readonly string[] = [],
): Record<string, string> {
  // the environment the call itself gets: `include.path=~/...` needs its HOME, GIT_DIR its repository
  const callEnv = { ...filterEnv(), ...isolatedGitEnv(env ? { env } : {}) };
  const output = gitRepositoriesEntered(git, cwd ?? process.cwd(), callEnv, args)
    .map(([dir, dirEnv]) => {
      try {
        return execFileSync(git, ["config", "--includes", "--get-regexp", "-z", DRIVER_KEYS], {
          cwd: dir,
          encoding: "utf-8",
          env: dirEnv,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 10_000,
        });
      } catch (error) {
        // exit 1: no such key. anything else: git cannot say what to switch off, so no call
        if ((error as { status?: number }).status === 1) return "";
        throw error;
      }
    })
    .join("");
  const neutral: Record<string, string> = {};
  for (const entry of output.split("\0")) {
    const key = entry.split("\n", 1)[0];
    if (!key) continue;
    const parts = key.split(".");
    if (parts[0] === "hook") {
      Object.assign(neutral, configHooksOff([key]));
      continue;
    }
    const variable = parts[parts.length - 1] ?? "";
    const replacement = NEUTRAL_DRIVER_VALUE[variable];
    if (replacement === undefined) continue;
    neutral[key] = replacement;
    // a filter that is required fails the command when its program is not what it expects
    if (parts[0] === "filter") neutral[`${parts.slice(0, -1).join(".")}.required`] = "false";
  }
  return neutral;
}

const DIFFING_COMMANDS = new Set(["diff", "log", "show"]);

/** `args` with `--no-ext-diff --no-textconv` right after a `diff`, `log` or `show` subcommand. */
function withoutDiffPrograms(args: string[]): string[] {
  let at = 0;
  while ((args[at] === "-c" || args[at] === "-C") && at + 1 < args.length) at += 2;
  const command = args[at];
  if (command === undefined || !DIFFING_COMMANDS.has(command)) return args;
  const missing = ["--no-ext-diff", "--no-textconv"].filter((flag) => !args.includes(flag));
  return missing.length === 0
    ? args
    : [...args.slice(0, at + 1), ...missing, ...args.slice(at + 1)];
}

type ShellOptions = NonNullable<Parameters<typeof $>[2]>;

export type GitExecOptions = Omit<ShellOptions, "env"> & {
  /** extra environment, merged over the restricted base and the isolation set. */
  env?: Record<string, string>;
  /** configuration to apply for this call only, as `key: value` (the command-line scope). The pinned program keys win over it. */
  config?: Record<string, string>;
};

/**
 * The environment for one isolated git call: the isolation set, `safe.directory` and the call's
 * own `config` as `GIT_CONFIG_*` entries, then `env` on top.
 */
export function isolatedGitEnv(
  options: Pick<GitExecOptions, "env" | "config"> = {},
): Record<string, string> {
  const config = { ...options.config, "safe.directory": "*" };
  const env: Record<string, string> = {
    ...GIT_ISOLATION_ENV,
    GIT_CONFIG_COUNT: String(Object.keys(config).length),
  };
  Object.entries(config).forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return { ...env, ...options.env };
}

/** The host's git, bound to the program it runs. */
export interface GitRunner {
  /** Run `git args` through `$` with the user and system configuration switched off. */
  gitExec(args: string[], options?: GitExecOptions): string;
  /** `gitExec` that does not block the host (see `$async`): for the calls that can run long. */
  gitExecAsync(args: string[], options?: GitExecOptions): Promise<string>;
  /**
   * The configuration that switches off every per-name program the repository (and the files it
   * includes) defines: a `filter`'s `clean`, `smudge` and `process`, a `diff`'s `textconv` and
   * `command`, a `merge`'s `driver`, and every `hook.<name>` it declares. Read with the user and system files ignored, so the keys
   * found are the repository's own, checked-out submodules' included. Empty when there is nothing
   * to neutralise; throws when git cannot say. `gitExec` applies it to every call; a caller that
   * spawns git itself passes it as `config`, and the `env` it adds to that call as `env`.
   */
  repositoryDriverConfig(cwd?: string, env?: Record<string, string>): Record<string, string>;
}

/**
 * The host's git runner. `program` names the git executable to run, asked at each call: an
 * absolute path from a directory the run's shell cannot write on a CI run (so a `git` planted in
 * `node_modules/.bin` and added to `PATH` is not the one that runs), or a bare name where the
 * host decides that is safe. It may throw to refuse the call.
 */
export function createGitExec(options: { program: () => string }): GitRunner {
  const { program } = options;
  const repositoryDriverConfig = (cwd?: string, env?: Record<string, string>) =>
    driverConfig(program(), cwd, env);
  const invocation = (args: string[], call: GitExecOptions): ShellOptions => {
    const { env, config, ...rest } = call;
    const drivers = driverConfig(program(), call.cwd, env, args);
    return {
      ...rest,
      env: isolatedGitEnv({
        env: { ...GIT_TRANSPORT_ENV, ...env },
        config: { ...config, ...GIT_PROGRAM_CONFIG, ...drivers },
      }),
    };
  };
  return {
    gitExec: (args, call = {}) => {
      const git = program();
      let shell: ShellOptions;
      try {
        shell = invocation(args, call);
      } catch (error) {
        return unreadConfig(git, args, call, error);
      }
      return $(git, withoutDiffPrograms(args), shell);
    },
    gitExecAsync: (args, call = {}) => {
      // outside the `try`: a host's refusal throws, as it does from `gitExec`
      const git = program();
      let shell: ShellOptions;
      try {
        shell = invocation(args, call);
      } catch (error) {
        return new Promise((done) => done(unreadConfig(git, args, call, error)));
      }
      return $async(git, withoutDiffPrograms(args), shell);
    },
    repositoryDriverConfig,
  };
}

/**
 * The syntax of a network allow-list: what an entry may be, how a written list is read, and the
 * policy a sandboxed command's network follows. Pure, with no imports, so a host's
 * configuration reader and its documentation can use it without starting anything. Which hosts
 * a product allows by default, and where its users write their own, stay with the product; the
 * mechanism that enforces a policy is `network.ts` and `egressProxy.ts`.
 */

/** `allowlist`: only `hosts`, through the egress proxy. `open`: the host's own network, unrestricted. */
type ShellNetworkMode = "allowlist" | "open";

export interface ShellNetworkPolicy {
  mode: ShellNetworkMode;
  /** what the proxy lets through in `allowlist` mode: the product's defaults and anything added to them. */
  hosts: string[];
  /** the entries added to the product's defaults by whoever configures it, kept apart for the host's own use. */
  extra?: string[];
}

const LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
/** a hostname of two or more labels, or `*.` and one. A bare `*`, an IP and a one-label name are not entries. */
const HOST_ENTRY = new RegExp(`^(\\*\\.)?${LABEL}(\\.${LABEL})+$`);

/** is `entry` a valid allow-list entry as written (already lower-case)? */
export function isShellNetworkHost(entry: string): boolean {
  if (entry.length > 253 || !HOST_ENTRY.test(entry)) return false;
  // the last label has a letter in it: `10.0.0.1` and `*.0.1` are addresses, not names.
  const last = entry.slice(entry.lastIndexOf(".") + 1);
  return /[a-z]/.test(last);
}

/**
 * Parse a written allow-list (comma- or newline-separated) into valid entries.
 * Strict on purpose: a scheme, port, path or stray punctuation is reported and
 * left out rather than quietly trimmed, because what is written here widens what
 * a hostile tree can reach, and it should mean exactly what it says. Only
 * hostnames and `*.hostname` are accepted; `*` alone is not, and neither is an IP.
 */
export function parseShellNetworkHosts(raw: string | undefined): {
  hosts: string[];
  ignored: string[];
} {
  const hosts: string[] = [];
  const ignored: string[] = [];
  for (const piece of (raw ?? "").split(/[\n,]/)) {
    const written = piece.trim();
    if (!written) continue;
    const entry = written.toLowerCase();
    if (!isShellNetworkHost(entry)) {
      ignored.push(written);
      continue;
    }
    if (!hosts.includes(entry)) hosts.push(entry);
  }
  return { hosts, ignored };
}

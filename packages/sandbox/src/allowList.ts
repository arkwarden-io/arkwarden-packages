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

/**
 * Country-code registries that sell names one level down (`example.co.uk`): a wildcard over
 * `<one of these>.<two letters>` covers every registrant of the country, not one owner.
 */
const COUNTRY_SECOND_LEVELS = new Set([
  "co",
  "com",
  "net",
  "org",
  "gov",
  "edu",
  "ac",
  "or",
  "ne",
  "go",
  "gob",
  "ltd",
  "plc",
  "sch",
  "mil",
  "nom",
  "id",
  "int",
]);

/**
 * Hosting and platform domains under which anyone can register or create a name (the private
 * section of the public suffix list, the ones an allow-list is most likely to be tempted by). A
 * curated list, not the whole of it: the README tells an operator to list exact hosts.
 */
const SHARED_HOSTING_SUFFIXES = new Set([
  "github.io",
  "githubusercontent.com",
  "gitlab.io",
  "amazonaws.com",
  "s3.amazonaws.com",
  "cloudfront.net",
  "elasticbeanstalk.com",
  "azurewebsites.net",
  "blob.core.windows.net",
  "cloudapp.azure.com",
  "azureedge.net",
  "azurefd.net",
  "trafficmanager.net",
  "appspot.com",
  "web.app",
  "firebaseapp.com",
  "run.app",
  "cloudfunctions.net",
  "herokuapp.com",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "r2.dev",
  "onrender.com",
  "fly.dev",
  "ngrok.io",
  "ngrok-free.app",
  "trycloudflare.com",
  "blogspot.com",
  "wordpress.com",
  "myshopify.com",
  "repl.co",
  "glitch.me",
  "surge.sh",
]);

/** is `base` (a name without its `*.`) a suffix under which names are sold or handed out to anyone? */
function isPublicSuffix(base: string): boolean {
  if (SHARED_HOSTING_SUFFIXES.has(base)) return true;
  const labels = base.split(".");
  return (
    labels.length === 2 &&
    (labels[1] ?? "").length === 2 &&
    COUNTRY_SECOND_LEVELS.has(labels[0] ?? "")
  );
}

/**
 * is `entry` a valid allow-list entry as written (already lower-case)? A wildcard over a public
 * suffix (`*.co.uk`, `*.github.io`, `*.amazonaws.com`) is not: anyone can register under one, so
 * it would admit a host an attacker owns. An exact host there is the operator's choice.
 */
export function isShellNetworkHost(entry: string): boolean {
  if (entry.length > 253 || !HOST_ENTRY.test(entry)) return false;
  // the last label has a letter in it: `10.0.0.1` and `*.0.1` are addresses, not names.
  const last = entry.slice(entry.lastIndexOf(".") + 1);
  if (!/[a-z]/.test(last)) return false;
  return !(entry.startsWith("*.") && isPublicSuffix(entry.slice(2)));
}

/**
 * Throw for the first entry of `hosts` that is not a valid allow-list entry. The parser leaves such
 * entries out of what it reads; this is for a host that builds the list itself, so an entry that
 * gets as far as the proxy is refused rather than quietly enforced.
 */
export function assertShellNetworkHosts(hosts: readonly string[]): void {
  for (const entry of hosts) {
    if (typeof entry !== "string" || !isShellNetworkHost(entry)) {
      throw new Error(
        `the shell network allow-list entry ${JSON.stringify(entry)} is not valid (a lower-case host name, or "*." and one; never a bare "*", an IP address or a wildcard over a public suffix such as "*.co.uk"); refusing to start with it`,
      );
    }
  }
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

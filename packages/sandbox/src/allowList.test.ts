import { describe, expect, it } from "vitest";
import { isShellNetworkHost, parseShellNetworkHosts } from "./allowList.ts";

describe("isShellNetworkHost", () => {
  it.each([
    "example.com",
    "a.b.example.com",
    "*.example.com",
    "registry-1.docker.io",
    "xn--bcher-kva.example",
  ])("accepts %s", (entry) => {
    expect(isShellNetworkHost(entry)).toBe(true);
  });

  it.each([
    "*.co.uk",
    "*.com.au",
    "*.github.io",
    "*.githubusercontent.com",
    "*.amazonaws.com",
    "*.s3.amazonaws.com",
    "*.cloudfront.net",
    "*.blob.core.windows.net",
    "*.appspot.com",
  ])("rejects the wildcard %s, which covers hosts anyone can register", (entry) => {
    expect(isShellNetworkHost(entry)).toBe(false);
    expect(parseShellNetworkHosts(entry)).toEqual({ hosts: [], ignored: [entry] });
  });

  it.each([
    "*.example.co.uk",
    "*.corp.github.io",
    "github.io",
    "s3.amazonaws.com",
    "example.co.uk",
  ])("still accepts %s, which names one owner's hosts or one exact host", (entry) => {
    expect(isShellNetworkHost(entry)).toBe(true);
  });

  it.each([
    "*",
    "*.com",
    "**.example.com",
    "foo.*.example.com",
    "example.*",
    "localhost",
    "10.0.0.1",
    "169.254.169.254",
    "*.0.0.1",
    "::1",
    "[::1]",
    "https://example.com",
    "example.com:443",
    "example.com/path",
    "exa mple.com",
    "-bad.example.com",
    "bad-.example.com",
    "under_score.example.com",
    "example..com",
    ".example.com",
    "example.com.",
    `${"a".repeat(64)}.example.com`,
  ])("rejects %j", (entry) => {
    expect(isShellNetworkHost(entry)).toBe(false);
  });
});

describe("parseShellNetworkHosts", () => {
  it("reads commas and newlines, lower-cases, and de-duplicates", () => {
    const { hosts, ignored } = parseShellNetworkHosts(
      "Mirror.Example.com, *.corp.example.com\nmirror.example.com\n\n",
    );
    expect(hosts).toEqual(["mirror.example.com", "*.corp.example.com"]);
    expect(ignored).toEqual([]);
  });

  it("reports an entry that is not a host instead of trimming it into one", () => {
    const { hosts, ignored } = parseShellNetworkHosts(
      "https://mirror.example.com\nmirror.example.com:8443\n10.1.2.3\n*\nok.example.com",
    );
    expect(hosts).toEqual(["ok.example.com"]);
    expect(ignored).toEqual([
      "https://mirror.example.com",
      "mirror.example.com:8443",
      "10.1.2.3",
      "*",
    ]);
  });

  it("is empty for nothing", () => {
    expect(parseShellNetworkHosts(undefined)).toEqual({
      hosts: [],
      ignored: [],
    });
    expect(parseShellNetworkHosts("")).toEqual({ hosts: [], ignored: [] });
  });
});

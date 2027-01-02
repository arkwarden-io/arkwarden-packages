import { copyFileSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { REGIONS, refresh } from "../scripts/refresh-prices.ts";
import { readAws } from "../scripts/refresh-prices-aws.ts";
import { readAzure } from "../scripts/refresh-prices-azure.ts";
import {
  type Fetch,
  firstPaidTier,
  isDue,
  one,
  type PriceFile,
  review,
} from "../scripts/refresh-prices-core.ts";
import { googleReader } from "../scripts/refresh-prices-gcp.ts";

// The sources are answered from `fixtures/prices/`: for AWS and Azure, rows and items cut from
// their answers of 2 January 2027, with some look-alikes; for Google, answers written in the
// documented shape of the Cloud Billing Catalog API.

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/prices/${name}`, import.meta.url), "utf8");
const listed = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`fixtures/prices/expected/${name}`, import.meta.url), "utf8"),
  ) as PriceFile;

type Item = { productName: string; armRegionName: string; meterName: string };
const azureItems = JSON.parse(fixture("azure-uksouth.json")) as Item[];
const google = JSON.parse(fixture("google.json")) as {
  services: unknown[];
  skus: Record<string, { skuId: string }[]>;
};

type Change = { csv?: (text: string) => string; items?: (items: Item[]) => Item[] };

/** Answers the three sources, and keeps every address and header that was asked for. */
function source(change: Change = {}) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const fetcher: Fetch = async (url, init) => {
    asked.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "pricing.us-east-1.amazonaws.com") {
      const [, service, region] = /aws\/(\w+)\/current\/(?:([a-z0-9-]+)\/)?index\.csv$/.exec(
        pathname,
      )!;
      const text = fixture(`aws/${service}${region ? `-${region}` : ""}.csv`);
      return new Response(change.csv ? change.csv(text) : text);
    }
    if (hostname === "prices.azure.com") {
      const filter = searchParams.get("$filter")!;
      const product = /productName eq '([^']+)'/.exec(filter)![1];
      const region = /armRegionName eq '([^']+)'/.exec(filter)![1];
      const items = (change.items ? change.items(azureItems) : azureItems).filter(
        (item) => item.productName === product && item.armRegionName === region,
      );
      return Response.json({ Items: items, NextPageLink: null });
    }
    if (pathname === "/v1/services") return Response.json({ services: google.services });
    return Response.json({ skus: google.skus[pathname.slice("/v1/".length, -"/skus".length)] });
  };
  return { fetcher, asked };
}

const DAY = "2027-01-02";
const prices = (list: PriceFile) =>
  Object.fromEntries(Object.entries(list.prices).map(([key, value]) => [key, value.price]));

describe("reading the sources", () => {
  it("reads the AWS list from the rows of its files", async () => {
    const list = await readAws(source().fetcher, "us-east-1", DAY);
    expect(list).toEqual(listed("aws-us-east-1.json"));
  });

  it("reads the Azure list, in pounds for the United Kingdom", async () => {
    const list = await readAzure(source().fetcher, "uksouth", DAY);
    expect(list).toEqual(listed("azure-uksouth.json"));
  });

  it("reads Google's answers, and sends the key in a header and in no address", async () => {
    const { fetcher, asked } = source();
    const list = await googleReader(fetcher, "test-key")("europe-west2", DAY);
    expect(prices(list)).toEqual(prices(listed("gcp-europe-west2.json")));
    expect(asked.every(({ url }) => !url.includes("test-key"))).toBe(true);
    expect(asked.every(({ headers }) => headers["x-goog-api-key"] === "test-key")).toBe(true);
    expect(JSON.stringify(list)).not.toContain("test-key");
  });

  it("names the key when a source has no match", async () => {
    const without = source({
      items: (items) => items.filter((item) => item.meterName !== "Automated Key Rotation"),
    });
    await expect(readAzure(without.fetcher, "uksouth", DAY)).rejects.toThrow(
      "keyvault_rotation in Azure uksouth: no match",
    );
  });

  it("names the key when a source has more than one match", async () => {
    const twice = source({
      csv: (text) => {
        const row = text.split("\n").find((line) => line.includes("AWSSecretsManager-Secrets"));
        return row ? `${text}${row}\n` : text;
      },
    });
    await expect(readAws(twice.fetcher, "us-east-1", DAY)).rejects.toThrow(
      "secret_month in AWS us-east-1: 2 matches",
    );
  });

  it("stops when a price that a region did not sell is now listed", async () => {
    const west = source({
      items: (items) => items.map((item) => ({ ...item, armRegionName: "ukwest" })),
    });
    // the saved items stand for UK West here, three-building storage among them
    await expect(readAzure(west.fetcher, "ukwest", DAY)).rejects.toThrow(
      /blob_zrs_gb in Azure ukwest: now listed/,
    );
  });

  it("asks no other address for a next page", async () => {
    const away: Fetch = async () =>
      Response.json({ Items: [], NextPageLink: "https://example.com/next" });
    await expect(readAzure(away, "uksouth", DAY)).rejects.toThrow("another address");
  });

  it("names the key when a price cannot be read, whichever source it is", async () => {
    const aws = source({
      csv: (text) => text.replace(/"0\.4000000000"/, '"1,00"'),
    });
    await expect(readAws(aws.fetcher, "us-east-1", DAY)).rejects.toThrow(
      "secret_month in AWS us-east-1: a price that cannot be read",
    );
    for (const bad of ["0.9", null, -1]) {
      const azure = source({
        items: (items) =>
          items.map((item) =>
            item.meterName === "Standard Gateway" ? { ...item, retailPrice: bad } : item,
          ) as Item[],
      });
      await expect(readAzure(azure.fetcher, "uksouth", DAY)).rejects.toThrow(
        "nat_hour in Azure uksouth: a price that cannot be read",
      );
    }
    const rows = [{ from: 0 }, { from: 5 }];
    expect(() =>
      firstPaidTier(
        rows,
        (row) => row.from,
        (row) => (row.from ? 1 : Number.NaN),
        "k",
        "here",
      ),
    ).toThrow("k in here: a price that cannot be read");
  });

  it("does not read an AWS price that is in another unit", async () => {
    const other = source({ csv: (text) => text.replaceAll('"Hrs"', '"1000 Hrs"') });
    await expect(readAws(other.fetcher, "us-east-1", DAY)).rejects.toThrow(
      "rds_t4g_medium_hour in AWS us-east-1: no match",
    );
  });

  it("reads a unit that a region writes without its s", async () => {
    const singular = source({ csv: (text) => text.replaceAll('"Requests"', '"Request"') });
    const list = await readAws(singular.fetcher, "us-east-1", DAY);
    expect(list).toEqual(listed("aws-us-east-1.json"));
  });

  it("does not convert a price that comes in another currency", async () => {
    const dollars = source({
      items: (items) => items.map((item) => ({ ...item, currencyCode: "USD" })),
    });
    await expect(readAzure(dollars.fetcher, "uksouth", DAY)).rejects.toThrow("answered in USD");
  });

  it("takes the first amount that costs something", () => {
    const rows = [
      { from: 0, price: 0 },
      { from: 5, price: 2 },
      { from: 50, price: 1 },
    ];
    const pick = (all: typeof rows) =>
      firstPaidTier(
        all,
        (row) => row.from,
        (row) => row.price,
        "k",
        "here",
      );
    expect(pick(rows).price).toBe(2);
    expect(pick(rows.slice(0, 1)).price).toBe(0);
    expect(() => one([], "k", "here")).toThrow("k in here: no match");
  });
});

const entry = (price: number) => ({
  price,
  unit: "hour",
  what: "a machine",
  source: "https://example.com",
  id: "1",
});
const list = (values: Record<string, number>, captured = DAY): PriceFile => ({
  cloud: "aws",
  region: "eu-west-2",
  regionName: "London",
  currency: "USD",
  captured,
  prices: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, entry(value)])),
});

describe("what looks wrong", () => {
  it("is a price that moved by more than a fifth, up or down", () => {
    const found = review(list({ a: 10, b: 10, c: 10 }), list({ a: 12, b: 12.1, c: 7.9 }));
    expect(found.moved).toHaveLength(3);
    expect(found.wrong.map((line) => line.split("`")[1])).toEqual(["b", "c"]);
  });

  it("is a key that went, and a price of 0", () => {
    const { wrong } = review(list({ a: 1, b: 1 }), list({ a: 0 }));
    expect(wrong.join("\n")).toContain("`a` is 0");
    expect(wrong.join("\n")).toContain("`b` is no longer in the list");
  });

  it("is nothing for the same list", () => {
    expect(review(list({ a: 1 }), list({ a: 1 }))).toEqual({ moved: [], wrong: [] });
  });

  it("writes a list that did not change only when its day is more than 14 days old", () => {
    const before = list({ a: 1 }, "2027-01-01");
    expect(isDue(before, list({ a: 1 }, "2027-01-15"))).toBe(false);
    expect(isDue(before, list({ a: 1 }, "2027-01-16"))).toBe(true);
    expect(isDue(before, list({ a: 2 }, "2027-01-02"))).toBe(true);
    expect(isDue(undefined, before)).toBe(true);
  });
});

describe("a whole run", () => {
  // Copies of the lists as the saved answers give them: the catalogue moves with the sources.
  const catalogue = fileURLToPath(new URL("fixtures/prices/expected/", import.meta.url));
  const names = ["aws-us-east-1.json", "azure-uksouth.json", "gcp-europe-west2.json"];
  const asBefore = (name: string) => readFileSync(join(catalogue, name), "utf8");

  /** One region of each cloud, which is what the saved answers cover. */
  async function run(options: { googleKey?: string; change?: Change; today?: string }) {
    const dir = mkdtempSync(join(tmpdir(), "prices-"));
    for (const name of names) copyFileSync(join(catalogue, name), join(dir, name));
    const all = { ...REGIONS };
    Object.assign(REGIONS, { aws: ["us-east-1"], azure: ["uksouth"], gcp: ["europe-west2"] });
    try {
      const result = await refresh({
        dir,
        today: options.today ?? "2027-02-01",
        googleKey: options.googleKey,
        fetcher: source(options.change).fetcher,
      });
      const now = (name: string) => readFileSync(join(dir, name), "utf8");
      return { ...result, now, files: readdirSync(dir).sort() };
    } finally {
      Object.assign(REGIONS, all);
    }
  }

  it("says that Google was not read without its key, and leaves its list", async () => {
    const result = await run({});
    expect(result.failed).toBe(false);
    expect(result.report).toContain("`GOOGLE_PRICES_API_KEY` is not set");
    expect(result.now("gcp-europe-west2.json")).toBe(asBefore("gcp-europe-west2.json"));
    expect(result.written).toEqual(["aws-us-east-1.json", "azure-uksouth.json"]);
    expect(result.report).toContain("No price moved");
  });

  it("writes no list of a cloud that could not be read whole, and fails", async () => {
    const change = { items: (items: Item[]) => items.slice(1) };
    const result = await run({ change, googleKey: "test-key" });
    expect(result.failed).toBe(true);
    expect(result.report).toContain("Azure was not read");
    expect(result.now("azure-uksouth.json")).toBe(asBefore("azure-uksouth.json"));
    expect(result.written).toEqual(["aws-us-east-1.json", "gcp-europe-west2.json"]);
    // no half-written file stays behind
    expect(result.files).toEqual(names);
  });

  it("points out a price that moved far", async () => {
    const change = {
      items: (items: Item[]) =>
        items.map((item) =>
          item.meterName === "Standard Gateway" ? { ...item, retailPrice: 0.9 } : item,
        ),
    };
    const result = await run({ change });
    expect(result.report).toMatch(/Looks wrong[\s\S]*`nat_hour` 0\.0352 to 0\.9 GBP/);
    expect(result.now("azure-uksouth.json")).toContain('"price": 0.9');
  });

  it("writes nothing on the day after a run", async () => {
    const result = await run({ today: "2027-01-03" });
    expect(result.written).toEqual([]);
    expect(result.now("aws-us-east-1.json")).toBe(asBefore("aws-us-east-1.json"));
  });
});

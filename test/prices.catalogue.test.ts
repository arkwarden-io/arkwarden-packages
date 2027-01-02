import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGIONS } from "../scripts/refresh-prices.ts";
import type { Cloud, PriceFile } from "../scripts/refresh-prices-core.ts";

// `catalogue/prices/` is copied into Cloud, which shows these figures to a person who fills in a
// template's form. Nothing else in this repo reads it.

type Schema = {
  type?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  minProperties?: number;
  minLength?: number;
  exclusiveMinimum?: number;
  pattern?: string;
  enum?: unknown[];
};

const catalogue = new URL("../catalogue/", import.meta.url);
const read = <T>(name: string) => JSON.parse(readFileSync(new URL(name, catalogue), "utf8")) as T;
const schema = read<Schema>("prices.schema.json");
const files = readdirSync(new URL("prices/", catalogue)).sort();
const lists = files.map((name) => [name, read<PriceFile>(`prices/${name}`)] as const);

/** The JSON Schema keywords `prices.schema.json` uses. Returns the paths that break it. */
function problems(value: unknown, rule: Schema, path = "$"): string[] {
  const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (rule.type && rule.type !== kind) return [`${path}: type`];
  const found: string[] = [];
  if (rule.enum && !rule.enum.includes(value)) found.push(`${path}: enum`);
  if (typeof value === "string") {
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) found.push(`${path}: pattern`);
    if (value.length < (rule.minLength ?? 0)) found.push(`${path}: minLength`);
  }
  if (typeof value === "number" && value <= (rule.exclusiveMinimum ?? -Infinity)) {
    found.push(`${path}: exclusiveMinimum`);
  }
  if (kind === "object") {
    const object = value as Record<string, unknown>;
    if (Object.keys(object).length < (rule.minProperties ?? 0))
      found.push(`${path}: minProperties`);
    for (const key of rule.required ?? [])
      if (!(key in object)) found.push(`${path}.${key}: required`);
    for (const [key, item] of Object.entries(object)) {
      const own =
        rule.properties?.[key] ??
        (typeof rule.additionalProperties === "object" ? rule.additionalProperties : undefined);
      if (own) found.push(...problems(item, own, `${path}.${key}`));
      else if (rule.additionalProperties === false) found.push(`${path}.${key}: additional`);
    }
  }
  return found;
}

const CURRENCY: Record<string, string> = { uksouth: "GBP", ukwest: "GBP" };
const currencyOf = ({ cloud, region }: PriceFile) =>
  cloud === "azure" ? (CURRENCY[region] ?? "EUR") : "USD";

describe("catalogue/prices", () => {
  it("has a list for every AWS and Azure region of the form, and London's for Google", () => {
    // Google's other lists appear once the job has its key.
    const optional = REGIONS.gcp.map((region) => `gcp-${region}.json`);
    const needed = [
      ...REGIONS.aws.map((region) => `aws-${region}.json`),
      ...REGIONS.azure.map((region) => `azure-${region}.json`),
      "gcp-europe-west2.json",
    ];
    expect(files.filter((name) => needed.includes(name))).toEqual([...needed].sort());
    expect(files.filter((name) => !needed.includes(name) && !optional.includes(name))).toEqual([]);
  });

  it.each(lists)("%s matches the schema and its name", (name, list) => {
    expect(problems(list, schema)).toEqual([]);
    expect(name).toBe(`${list.cloud}-${list.region}.json`);
    expect(list.currency).toBe(currencyOf(list));
  });

  /** Every key of a cloud, less what one region cannot have. */
  it.each(["aws", "azure"] as Cloud[])("%s lists have the same keys", (cloud) => {
    const of = lists.filter(([, list]) => list.cloud === cloud).map(([, list]) => list);
    const all = [...new Set(of.flatMap((list) => Object.keys(list.prices)))].sort();
    for (const list of of) {
      const without = all.filter((key) => {
        // a second copy in the list's own region is not a choice
        if (list.region === "eu-west-1") return !key.endsWith("_ireland") && !/_ireland_/.test(key);
        if (list.region === "eu-central-1") return !/_frankfurt(_|$)/.test(key);
        // UK West sells no storage with copies in three buildings
        if (list.region === "ukwest") return !/_g?zrs_/.test(key);
        return true;
      });
      expect(Object.keys(list.prices).sort(), list.region).toEqual(without);
    }
    expect(all).toHaveLength(cloud === "aws" ? 40 : 39);
  });
});

describe("catalogue/prices.schema.json refuses", () => {
  const valid = lists[0]![1];
  const [key, entry] = Object.entries(valid.prices)[0]!;
  const check = (change: Record<string, unknown>) => problems({ ...valid, ...change }, schema);

  it("accepts the list that the cases below change", () => {
    expect(check({})).toEqual([]);
  });

  it.each([
    ["a price of 0", { prices: { [key]: { ...entry, price: 0 } } }],
    ["a price as text", { prices: { [key]: { ...entry, price: "1" } } }],
    ["a price without its source", { prices: { [key]: { ...entry, source: undefined, x: 1 } } }],
    ["an empty list", { prices: {} }],
    ["another currency", { currency: "CHF" }],
    ["a time in the day", { captured: "2027-01-02T00:00:00Z" }],
    ["another key", { note: "x" }],
  ])("%s", (_, change) => {
    expect(check(change)).not.toEqual([]);
  });
});

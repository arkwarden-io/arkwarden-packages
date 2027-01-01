import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// `catalogue/modules.json` is copied into Cloud and into the templates repository, and a product
// accepts a module only with exactly the version listed here. Nothing else in this repo reads it.

type Module = {
  source: string;
  version: string;
  status: string;
  licence: string;
  released: string;
  sandbox: unknown;
  backup?: { resource: string; input: string; unit: string };
};

type Schema = {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean;
  items?: Schema;
  minItems?: number;
  minLength?: number;
  pattern?: string;
  enum?: unknown[];
  if?: Schema;
  then?: Schema;
  else?: Schema;
};

function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../catalogue/${name}`, import.meta.url), "utf8"));
}

const list = read("modules.json") as { updated: string; modules: Module[] };
const schema = read("modules.schema.json") as Schema;

/** The JSON Schema keywords `modules.schema.json` uses. Returns the paths that break it. */
function problems(value: unknown, rule: Schema, path = "$"): string[] {
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (rule.type && ![rule.type].flat().includes(kind)) return [`${path}: type`];
  const found: string[] = [];
  if (rule.enum && !rule.enum.includes(value)) found.push(`${path}: enum`);
  if (typeof value === "string") {
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) found.push(`${path}: pattern`);
    if (value.length < (rule.minLength ?? 0)) found.push(`${path}: minLength`);
  }
  if (Array.isArray(value)) {
    if (value.length < (rule.minItems ?? 0)) found.push(`${path}: minItems`);
    if (rule.items) {
      for (const [i, item] of value.entries())
        found.push(...problems(item, rule.items, `${path}[${i}]`));
    }
  }
  if (kind === "object") {
    const object = value as Record<string, unknown>;
    for (const key of rule.required ?? [])
      if (!(key in object)) found.push(`${path}.${key}: required`);
    for (const [key, item] of Object.entries(object)) {
      const own = rule.properties?.[key];
      if (own) found.push(...problems(item, own, `${path}.${key}`));
      else if (rule.additionalProperties === false) found.push(`${path}.${key}: additional`);
    }
  }
  if (rule.if) {
    const branch = problems(value, rule.if, path).length === 0 ? rule.then : rule.else;
    if (branch) found.push(...problems(value, branch, path));
  }
  return found;
}

/**
 * Every module call of the examples of the nine first templates and the three starter setups
 * (`first/` and `all/`), written as the examples write it. A change to an example changes this
 * list and `modules.json` together.
 */
const EXAMPLE_CALLS: Record<string, [source: string, version: string][]> = {
  "storage-aws": [
    ["terraform-aws-modules/s3-bucket/aws", "5.18.0"],
    ["terraform-aws-modules/s3-bucket/aws//modules/notification", "5.18.0"],
  ],
  "storage-azure": [["Azure/avm-res-storage-storageaccount/azurerm", "0.11.1"]],
  "storage-gcp": [
    ["terraform-google-modules/cloud-storage/google//modules/simple_bucket", "12.4.1"],
  ],
  "database-aws": [
    ["terraform-aws-modules/rds/aws", "7.2.2"],
    ["terraform-aws-modules/security-group/aws", "6.0.0"],
  ],
  "database-azure": [["Azure/avm-res-dbforpostgresql-flexibleserver/azurerm", "0.3.0"]],
  "database-gcp": [["GoogleCloudPlatform/sql-db/google//modules/postgresql", "28.4.0"]],
  "function-aws-api": [
    ["terraform-aws-modules/lambda/aws", "8.13.4"],
    ["terraform-aws-modules/apigateway-v2/aws", "6.1.1"],
  ],
  "function-azure-api": [
    ["Azure/avm-res-insights-component/azurerm", "0.5.0"],
    ["Azure/avm-res-storage-storageaccount/azurerm", "0.11.1"],
    ["Azure/avm-res-web-serverfarm/azurerm", "2.1.0"],
    ["Azure/avm-res-web-site/azurerm", "0.25.1"],
  ],
  "function-gcp-api": [
    ["terraform-google-modules/cloud-storage/google//modules/simple_bucket", "12.4.1"],
    ["GoogleCloudPlatform/lb-http/google//modules/serverless_negs", "14.3.0"],
  ],
  "starter-aws": [
    ["terraform-aws-modules/kms/aws", "4.2.2"],
    ["terraform-aws-modules/s3-bucket/aws", "5.18.0"],
    ["terraform-aws-modules/security-group/aws", "6.0.0"],
    ["terraform-aws-modules/vpc/aws", "6.9.0"],
  ],
  "starter-azure": [
    ["Azure/avm-res-network-virtualnetwork/azurerm", "0.23.0"],
    ["Azure/avm-res-storage-storageaccount/azurerm", "0.11.1"],
  ],
  "starter-gcp": [
    ["terraform-google-modules/cloud-router/google", "9.1.0"],
    ["terraform-google-modules/cloud-storage/google//modules/simple_bucket", "12.4.1"],
    ["terraform-google-modules/network/google", "18.4.0"],
  ],
};

const key = (source: string, version: string) => `${source}@${version}`;
const listed = list.modules.map((m) => key(m.source, m.version));

describe("catalogue/modules.json", () => {
  it("matches its schema", () => {
    expect(problems(list, schema)).toEqual([]);
  });

  it("lists each source and version once", () => {
    expect(listed).toEqual([...new Set(listed)]);
  });

  it.each(Object.entries(EXAMPLE_CALLS))("lists every module that %s calls", (_, calls) => {
    // a submodule counts as its module
    const wanted = calls.map(([source, version]) => key(source.split("//")[0] ?? "", version));
    expect(wanted.filter((module) => !listed.includes(module))).toEqual([]);
  });

  it("lists nothing that no example calls", () => {
    const called = new Set(
      Object.values(EXAMPLE_CALLS)
        .flat()
        .map(([source, version]) => key(source.split("//")[0] ?? "", version)),
    );
    expect(listed.filter((module) => !called.has(module))).toEqual([]);
  });

  it("has every module as a candidate until a real run", () => {
    expect(list.modules.filter((m) => m.status !== "candidate" || m.sandbox !== null)).toEqual([]);
  });

  it("names where each database module takes its days or count of backups", () => {
    const backups = Object.fromEntries(
      list.modules.flatMap((m) => (m.backup ? [[m.source, m.backup]] : [])),
    );
    expect(backups).toEqual({
      "Azure/avm-res-dbforpostgresql-flexibleserver/azurerm": {
        resource: "azurerm_postgresql_flexible_server",
        input: "backup_retention_days",
        unit: "days",
      },
      "GoogleCloudPlatform/sql-db/google": {
        resource: "google_sql_database_instance",
        input: "backup_configuration.retained_backups",
        unit: "backups",
      },
      "terraform-aws-modules/rds/aws": {
        resource: "aws_db_instance",
        input: "backup_retention_period",
        unit: "days",
      },
    });
  });
});

describe("catalogue/modules.schema.json refuses", () => {
  const valid = list.modules[0] as Module;
  const check = (change: Record<string, unknown>) =>
    problems({ updated: list.updated, modules: [{ ...valid, ...change }] }, schema);

  it("accepts the entry that the cases below change", () => {
    expect(check({})).toEqual([]);
  });

  it.each([
    ["a version range", { version: "~> 5.18" }],
    ["a partial version", { version: "5.18" }],
    ["a v prefix", { version: "v5.18.0" }],
    ["a path in the source", { source: "terraform-aws-modules/s3-bucket/aws//modules/x" }],
    ["a git address", { source: "git::https://example.com/x.git" }],
    ["another status", { status: "approved" }],
    ["a candidate with a sandbox run", { sandbox: "run 1" }],
    ["a tested module without a sandbox run", { status: "tested" }],
    ["a missing licence", { licence: "" }],
    ["a date with a time", { released: "2026-11-17T13:46:58Z" }],
    ["another key", { note: "x" }],
    ["another backup unit", { backup: { resource: "r", input: "i", unit: "weeks" } }],
  ])("%s", (_, change) => {
    expect(check(change)).not.toEqual([]);
  });
});

/**
 * AWS list prices from the Price List Bulk API, which needs no key. Only the file of one region and
 * one service is read at a time, line by line: the EC2 file of one region is over 200 MB.
 */
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import {
  type Fetch,
  firstPaidTier,
  get,
  type Price,
  type PriceFile,
} from "./refresh-prices-core.ts";

const BASE = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws";

const REGION_NAMES: Record<string, string> = {
  "eu-west-2": "London",
  "eu-west-1": "Ireland",
  "eu-central-1": "Frankfurt",
  "us-east-1": "North Virginia",
};

type Row = Record<string, string>;

type Rule = {
  key: string;
  service: string;
  /** The usage type without its region prefix, as a regular expression. */
  usage?: string;
  where?: Row;
  /** The source's `Unit`. A row in another unit is no match, so a changed unit stops the run. */
  measure: string;
  unit: string;
  what: string;
  /** A service with one price list for all regions. */
  global?: true;
  /** The region of a second copy. The key is left out of that region's own list. */
  second?: string;
  /** The price is in the second region's file, not in the file of the list's region. */
  inSecond?: true;
};

const POSTGRES = { "Database Engine": "PostgreSQL" };

function database(size: string): Rule[] {
  const key = size.replace(".", "_");
  const machine = { ...POSTGRES, "Instance Type": `db.${size}` };
  return [
    {
      key: `rds_${key}_hour`,
      service: "AmazonRDS",
      usage: "InstanceUsage:db\\.[a-z0-9.]+",
      where: { ...machine, "Deployment Option": "Single-AZ" },
      measure: "Hrs",
      unit: "hour",
      what: `db.${size}, PostgreSQL, one building`,
    },
    {
      key: `rds_${key}_two_hour`,
      service: "AmazonRDS",
      usage: "Multi-AZUsage:db\\.[a-z0-9.]+",
      where: { ...machine, "Deployment Option": "Multi-AZ" },
      measure: "Hrs",
      unit: "hour",
      what: `db.${size}, PostgreSQL, with a standby in a second building`,
    },
  ];
}

const S3_STORAGE = {
  usage: "TimedStorage-ByteHrs",
  where: { "Volume Type": "Standard" },
  measure: "GB-Mo",
};
const S3_PUT = { usage: "Requests-Tier1", where: { Group: "S3-API-Tier1" }, measure: "Requests" };
const S3_TO_IA = {
  usage: "Requests-Tier4",
  where: { operation: "S3-SIATransition" },
  measure: "Requests",
};

function secondCopy(suffix: string, region: string): Rule[] {
  const name = REGION_NAMES[region];
  const shared = { service: "AmazonS3", second: region, inSecond: true as const };
  return [
    {
      ...shared,
      ...S3_STORAGE,
      key: `s3_gb_${suffix}`,
      unit: "GB a month",
      what: `File storage (S3 Standard), ${name}, first 50 TB`,
    },
    {
      ...shared,
      ...S3_PUT,
      key: `s3_put_${suffix}`,
      unit: "request",
      what: `Adding one file, ${name}`,
    },
    {
      ...shared,
      ...S3_TO_IA,
      key: `s3_to_ia_${suffix}`,
      unit: "file moved",
      what: `Moving one file to Standard-Infrequent Access, ${name}`,
    },
  ];
}

const transfer = (suffix: string, region: string): Rule => ({
  key: `transfer_${suffix}_gb`,
  service: "AWSDataTransfer",
  // Data between two regions, not the accelerated or the multipath kind.
  usage: "[A-Z]{2,3}[0-9]?-AWS-Out-Bytes",
  where: { "Transfer Type": "InterRegion Outbound", "To Region Code": region },
  measure: "GB",
  second: region,
  unit: "GB",
  what: `Data sent from {region} to ${REGION_NAMES[region]}`,
});

const rule = (
  key: string,
  service: string,
  usage: string,
  measure: string,
  unit: string,
  what: string,
  where?: Row,
): Rule => ({ key, service, usage, measure, unit, what, ...(where ? { where } : {}) });

const RULES: Rule[] = [
  ...["t4g.medium", "m8g.large", "r8g.large", "r8g.xlarge"].flatMap(database),
  rule(
    "rds_gb",
    "AmazonRDS",
    "RDS:GP3-Storage",
    "GB-Mo",
    "GB a month",
    "Database storage (gp3), one building",
    {
      ...POSTGRES,
      "Deployment Option": "Single-AZ",
    },
  ),
  rule(
    "rds_two_gb",
    "AmazonRDS",
    "RDS:Multi-AZ-GP3-Storage",
    "GB-Mo",
    "GB a month",
    "Database storage (gp3), two buildings",
    { ...POSTGRES, "Deployment Option": "Multi-AZ" },
  ),
  rule(
    "rds_backup_gb",
    "AmazonRDS",
    "RDS:ChargedBackupUsage",
    "GB-Mo",
    "GB a month",
    "Backups beyond the size of the database",
    POSTGRES,
  ),
  rule(
    "insights_vcpu_hour",
    "AmazonCloudWatch",
    "CW:DatabaseInsights-vCPU-Hours",
    "vCPU-Hours",
    "processor hour",
    "Database Insights, Advanced, RDS PostgreSQL",
    { operation: "RDS-PostgreSQL:Provisioned" },
  ),
  rule(
    "secret_month",
    "AWSSecretsManager",
    "AWSSecretsManager-Secrets",
    "Secrets",
    "secret a month",
    "A password kept in Secrets Manager",
  ),
  rule(
    "cw_ingest_gb",
    "AmazonCloudWatch",
    "DataProcessing-Bytes",
    "GB",
    "GB collected",
    "Logs sent to CloudWatch (standard class)",
    { operation: "PutLogEvents", Version: "Current" },
  ),
  rule(
    "cw_vended_gb",
    "AmazonCloudWatch",
    "VendedLog-Bytes",
    "GB",
    "GB collected",
    "Logs that AWS services send to CloudWatch, first 10 TB",
    { operation: "PutLogEvents", Version: "Current" },
  ),
  rule(
    "cw_store_gb",
    "AmazonCloudWatch",
    "TimedStorage-ByteHrs",
    "GB-Mo",
    "GB a month",
    "Logs kept in CloudWatch",
    { "Product Family": "Storage Snapshot", Version: "Current" },
  ),
  {
    ...S3_STORAGE,
    key: "s3_gb",
    service: "AmazonS3",
    unit: "GB a month",
    what: "File storage (S3 Standard), {region}, first 50 TB",
  },
  {
    ...S3_PUT,
    key: "s3_put",
    service: "AmazonS3",
    unit: "request",
    what: "Adding one file, {region}",
  },
  rule(
    "s3_get",
    "AmazonS3",
    "Requests-Tier2",
    "Requests",
    "request",
    "Reading one file, {region}",
    {
      Group: "S3-API-Tier2",
    },
  ),
  {
    ...S3_TO_IA,
    key: "s3_to_ia",
    service: "AmazonS3",
    unit: "file moved",
    what: "Moving one file to Standard-Infrequent Access, {region}",
  },
  ...secondCopy("ireland", "eu-west-1"),
  ...secondCopy("frankfurt", "eu-central-1"),
  transfer("ireland", "eu-west-1"),
  transfer("frankfurt", "eu-central-1"),
  rule(
    "lambda_request",
    "AWSLambda",
    "Request",
    "Requests",
    "request",
    "Lambda request, x86 processor",
    {
      Group: "AWS-Lambda-Requests",
    },
  ),
  rule(
    "lambda_request_arm",
    "AWSLambda",
    "Request-ARM",
    "Requests",
    "request",
    "Lambda request, Arm processor",
    {
      Group: "AWS-Lambda-Requests-ARM",
    },
  ),
  rule(
    "lambda_gb_second",
    "AWSLambda",
    "Lambda-GB-Second",
    "Lambda-GB-Second",
    "GB-second",
    "Lambda running time, x86, first tier",
  ),
  rule(
    "lambda_gb_second_arm",
    "AWSLambda",
    "Lambda-GB-Second-ARM",
    "Lambda-GB-Second",
    "GB-second",
    "Lambda running time, Arm, first tier",
  ),
  rule(
    "apigw_request",
    "AmazonApiGateway",
    "ApiGatewayHttpRequest",
    "Requests",
    "request",
    "API Gateway HTTP API request, first 300 million",
  ),
  rule("xray_trace", "AWSXRay", "XRay-TracesStored", "traces", "trace", "X-Ray trace recorded"),
  rule(
    "kms_key_month",
    "awskms",
    "KMS-Keys",
    "Keys",
    "key version a month",
    "One encryption key that you manage",
  ),
  rule(
    "public_ip_hour",
    "AmazonVPC",
    "PublicIPv4:InUseAddress",
    "Hrs",
    "hour",
    "Public IPv4 address in use",
  ),
  {
    ...rule(
      "dns_zone_month",
      "AmazonRoute53",
      "HostedZone",
      "HostedZone",
      "zone a month",
      "Route 53 DNS zone, first 25",
    ),
    global: true,
  },
  {
    ...rule(
      "dns_query",
      "AmazonRoute53",
      "DNS-Queries",
      "Queries",
      "lookup",
      "Route 53 DNS lookup, first billion",
      {
        "Routing Type": "Standard",
      },
    ),
    global: true,
  },
  rule("nat_hour", "AmazonEC2", "NatGateway-Hours", "Hrs", "hour", "NAT gateway", {
    operation: "NatGateway",
  }),
  rule("nat_gb", "AmazonEC2", "NatGateway-Bytes", "GB", "GB", "Data through the NAT gateway", {
    operation: "NatGateway",
  }),
];

/** A region prefix such as `EUW2-`, `EU-` or `us-east-1-`. Some regions have none. */
const PREFIX = "(?:[A-Z]{2,3}[0-9]?-|[a-z]{2}-[a-z]+-[0-9]-)?";

/** The keys that a region's own list has: a second copy in the same region is not a choice. */
const rulesFor = (region: string) => RULES.filter((one) => one.second !== region);

/** One line of the CSV. A field in quotes may hold commas and doubled quotes. */
function cells(line: string): string[] {
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (quoted) {
      if (char !== '"') field += char;
      else if (line[at + 1] === '"') {
        field += '"';
        at++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      out.push(field);
      field = "";
    } else field += char;
  }
  out.push(field);
  return out;
}

const matches = (row: Row, { usage, where, measure }: Rule, region: string | null) =>
  row.TermType === "OnDemand" &&
  row.Currency === "USD" &&
  // Lambda writes the same unit without its "s" in the European regions.
  (row.Unit === measure || `${row.Unit}s` === measure) &&
  (region === null || (row["Region Code"] ?? row["From Region Code"]) === region) &&
  (!usage || new RegExp(`^${PREFIX}${usage}$`).test(row.usageType ?? "")) &&
  Object.entries(where ?? {}).every(([column, value]) => row[column] === value);

/** The rows of one file that answer the rules. The file is not kept. */
async function scan(fetcher: Fetch, url: string, rules: Rule[], region: string | null) {
  const found = new Map<Rule, Row[]>(rules.map((one) => [one, []]));
  const response = await get(fetcher, url);
  if (!response.body) throw new Error(`${url} answered with nothing`);
  let header: string[] | null = null;
  const input = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
  for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (!header) {
      if (line.startsWith('"SKU"')) header = cells(line);
      continue;
    }
    if (!line.includes("OnDemand")) continue;
    const values = cells(line);
    const row: Row = {};
    for (const [at, name] of header.entries()) if (values[at]) row[name] = values[at] as string;
    for (const one of rules) if (matches(row, one, region)) found.get(one)?.push(row);
  }
  return found;
}

export async function readAws(
  fetcher: Fetch,
  region: string,
  captured: string,
): Promise<PriceFile> {
  const regionName = REGION_NAMES[region];
  if (!regionName) throw new Error(`no name for the AWS region ${region}`);
  const files = new Map<string, { region: string | null; rules: Rule[] }>();
  for (const one of rulesFor(region)) {
    const from = one.global ? null : one.inSecond ? (one.second as string) : region;
    const url = `${BASE}/${one.service}/current/${from ? `${from}/` : ""}index.csv`;
    const file = files.get(url) ?? { region: from, rules: [] };
    file.rules.push(one);
    files.set(url, file);
  }
  const found = new Map<string, Price>();
  for (const [url, file] of files) {
    for (const [one, rows] of await scan(fetcher, url, file.rules, file.region)) {
      const row = firstPaidTier(
        rows,
        (r) => Number(r.StartingRange),
        (r) => Number(r.PricePerUnit),
        one.key,
        `AWS ${region}`,
      );
      found.set(one.key, {
        price: Number(row.PricePerUnit),
        unit: one.unit,
        what: one.what.replace("{region}", regionName),
        source: url.replace(/index\.csv$/, "index.json"),
        id: row.SKU as string,
      });
    }
  }
  return {
    cloud: "aws",
    region,
    regionName,
    currency: "USD",
    captured,
    // In the order of the rules, whichever file answered first.
    prices: Object.fromEntries(
      rulesFor(region).map((one) => [one.key, found.get(one.key) as Price]),
    ),
  };
}

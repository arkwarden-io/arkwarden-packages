/**
 * Google Cloud list prices from the Cloud Billing Catalog API, which needs a free API key. The key
 * is sent in a header, so that no address holds it. A price is named by its service, the start of
 * its description, its region and its unit.
 *
 * The descriptions below have not been read with a key yet. A wrong one stops the run with the
 * name of its key, and nothing is written for Google.
 */
import {
  type Fetch,
  firstPaidTier,
  get,
  one,
  type Price,
  type PriceFile,
} from "./refresh-prices-core.ts";

const BASE = "https://cloudbilling.googleapis.com/v1";

const REGION_NAMES: Record<string, string> = {
  "europe-west2": "London",
  "europe-west1": "Belgium",
  "europe-west3": "Frankfurt",
  "us-central1": "Iowa",
};

/** The region of the API that a rule reads: the list's own, the EU multi-region or the global one. */
type Place = "region" | "eu" | "global";

type Rule = [
  key: string,
  service: string,
  description: string,
  place: Place,
  usageUnit: string,
  /** How many of the source's units make one of ours. A size of a unit, never a currency. */
  per: number,
  unit: string,
  what: string,
];

const SQL = "Cloud SQL";
const STORAGE = "Cloud Storage";
const RUN = "Cloud Run";
const LOGGING = "Cloud Logging";
const NET = "Compute Engine";
const PG = "Cloud SQL for PostgreSQL:";

const RULES: Rule[] = [
  [
    "sql_vcpu_hour",
    SQL,
    `${PG} Zonal - vCPU in`,
    "region",
    "h",
    1,
    "hour",
    "Cloud SQL for PostgreSQL, one vCPU, one building",
  ],
  [
    "sql_gib_hour",
    SQL,
    `${PG} Zonal - RAM in`,
    "region",
    "GiBy.h",
    1,
    "GiB hour",
    "Cloud SQL, 1 GiB of memory, one building",
  ],
  [
    "sql_ha_vcpu_hour",
    SQL,
    `${PG} Regional - vCPU in`,
    "region",
    "h",
    1,
    "hour",
    "Cloud SQL, one vCPU with a second building (the whole price)",
  ],
  [
    "sql_ha_gib_hour",
    SQL,
    `${PG} Regional - RAM in`,
    "region",
    "GiBy.h",
    1,
    "GiB hour",
    "Cloud SQL, 1 GiB of memory with a second building (the whole price)",
  ],
  [
    "sql_ssd_gib_month",
    SQL,
    `${PG} Zonal - Standard storage in`,
    "region",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud SQL SSD storage, one building",
  ],
  [
    "sql_ha_ssd_gib_month",
    SQL,
    `${PG} Regional - Standard storage in`,
    "region",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud SQL SSD storage with a second building (the whole price)",
  ],
  [
    "sql_backup_gib_month",
    SQL,
    `${PG} Backups in`,
    "region",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud SQL backups",
  ],
  [
    "gcs_standard_gib_month",
    STORAGE,
    "Standard Storage",
    "region",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud Storage Standard, {region}",
  ],
  [
    "gcs_eu_standard_gib_month",
    STORAGE,
    "Standard Storage Europe Multi-region",
    "eu",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud Storage Standard, EU multi-region",
  ],
  [
    "gcs_nearline_gib_month",
    STORAGE,
    "Nearline Storage",
    "region",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud Storage Nearline, {region}",
  ],
  [
    "gcs_eu_nearline_gib_month",
    STORAGE,
    "Nearline Storage Europe Multi-region",
    "eu",
    "GiBy.mo",
    1,
    "GiB month",
    "Cloud Storage Nearline, EU multi-region",
  ],
  [
    "gcs_retrieval_nearline_gib",
    STORAGE,
    "Nearline Storage Data Retrieval",
    "region",
    "GiBy",
    1,
    "GiB",
    "Reading a file from Nearline",
  ],
  [
    "gcs_class_a_1000",
    STORAGE,
    "Regional Standard Class A Operations",
    "global",
    "count",
    1000,
    "1,000 operations",
    "Writing and listing, bucket in one region",
  ],
  [
    "gcs_eu_class_a_1000",
    STORAGE,
    "Multi-Region Standard Class A Operations",
    "global",
    "count",
    1000,
    "1,000 operations",
    "Writing and listing, multi-region bucket",
  ],
  [
    "gcs_class_b_1000",
    STORAGE,
    "Regional Standard Class B Operations",
    "global",
    "count",
    1000,
    "1,000 operations",
    "Reading",
  ],
  [
    "gcs_eu_replication_gib",
    STORAGE,
    "Network Data Transfer GCP Replication within Europe",
    "eu",
    "GiBy",
    1,
    "GiB",
    "Copying new data between places inside the EU multi-region",
  ],
  [
    "run_vcpu_second",
    RUN,
    "Services CPU (Request-based billing)",
    "region",
    "s",
    1,
    "vCPU second",
    "Cloud Run request-based billing, {region}, busy",
  ],
  [
    "run_gib_second",
    RUN,
    "Services Memory (Request-based billing)",
    "region",
    "GiBy.s",
    1,
    "GiB second",
    "Cloud Run request-based billing, {region}, busy",
  ],
  [
    "run_idle_vcpu_second",
    RUN,
    "Services Min Instance CPU (Request-based billing)",
    "region",
    "s",
    1,
    "vCPU second",
    "Cloud Run minimum instance, waiting",
  ],
  [
    "run_idle_gib_second",
    RUN,
    "Services Min Instance Memory (Request-based billing)",
    "region",
    "GiBy.s",
    1,
    "GiB second",
    "Cloud Run minimum instance, waiting",
  ],
  [
    "run_requests_million",
    RUN,
    "Requests",
    "region",
    "count",
    1_000_000,
    "1,000,000 requests",
    "Cloud Run requests",
  ],
  [
    "lb_rules_hour",
    NET,
    "Cloud Load Balancer Forwarding Rule Minimum Global",
    "global",
    "h",
    1,
    "hour",
    "Global forwarding rules, the first 5 together",
  ],
  [
    "lb_data_gib",
    NET,
    "Global External Application Load Balancer Inbound Data Processing",
    "region",
    "GiBy",
    1,
    "GiB",
    "Data through the load balancer, {region}, each direction",
  ],
  [
    "log_ingest_gib",
    LOGGING,
    "Log Storage cost",
    "global",
    "GiBy",
    1,
    "GiB",
    "Cloud Logging storage, one log bucket",
  ],
  [
    "log_keep_gib_month",
    LOGGING,
    "Log Retention cost",
    "global",
    "GiBy.mo",
    1,
    "GiB month",
    "Keeping logs longer than 30 days",
  ],
  [
    "log_network_gib",
    LOGGING,
    "Vended Logs cost",
    "global",
    "GiBy",
    1,
    "GiB",
    "Records of network traffic (vended network logs)",
  ],
  [
    "net_telemetry_gib",
    "Networking",
    "Network Telemetry",
    "global",
    "GiBy",
    1,
    "GiB",
    "Producing records of network traffic (network telemetry), on top of storing them",
  ],
  [
    "nat_machine_hour",
    NET,
    "Networking Cloud Nat Gateway Uptime",
    "global",
    "h",
    1,
    "machine hour",
    "Cloud NAT, for each machine that uses it, up to 32",
  ],
  [
    "nat_most_hour",
    NET,
    "Networking Cloud Nat Gateway Maximum Uptime",
    "global",
    "h",
    1,
    "hour",
    "Cloud NAT, more than 32 machines",
  ],
  [
    "nat_data_gib",
    NET,
    "Networking Cloud Nat Data Processing",
    "global",
    "GiBy",
    1,
    "GiB",
    "Data through Cloud NAT",
  ],
  [
    "nat_address_hour",
    NET,
    "Static and Ephemeral IP Addresses for Cloud NAT",
    "global",
    "h",
    1,
    "hour",
    "Public address of Cloud NAT",
  ],
  [
    "kms_key_month",
    "Cloud Key Management Service (KMS)",
    "Active software symmetric key versions",
    "global",
    "mo",
    1,
    "key version month",
    "Cloud KMS software key, one active version",
  ],
];

type Sku = {
  skuId: string;
  description: string;
  serviceRegions: string[];
  category: { usageType: string };
  pricingInfo: {
    pricingExpression: {
      usageUnit: string;
      tieredRates: {
        startUsageAmount?: number;
        unitPrice: { currencyCode: string; units?: string; nanos?: number };
      }[];
    };
  }[];
};

/** Every page of a list of the catalogue. */
async function pages<T>(fetcher: Fetch, apiKey: string, path: string, field: string): Promise<T[]> {
  const all: T[] = [];
  let token = "";
  do {
    const url = `${BASE}/${path}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`;
    const page = (await (
      await get(fetcher, url, { headers: { "x-goog-api-key": apiKey } })
    ).json()) as Record<string, unknown>;
    all.push(...((page[field] as T[] | undefined) ?? []));
    token = (page.nextPageToken as string | undefined) ?? "";
  } while (token);
  return all;
}

const amount = (price: { units?: string; nanos?: number }) =>
  Number(price.units ?? 0) + (price.nanos ?? 0) / 1e9;

/** One reader for all regions, so that each service is asked once. */
export function googleReader(fetcher: Fetch, apiKey: string) {
  let services: Promise<{ name: string; displayName: string }[]> | undefined;
  const skus = new Map<string, Promise<Sku[]>>();

  async function skusOf(service: string, key: string): Promise<{ from: string; list: Sku[] }> {
    services ??= pages(fetcher, apiKey, "services?pageSize=5000", "services");
    const { name } = one(
      (await services).filter((s) => s.displayName === service),
      key,
      `the Google service ${service}`,
    );
    const path = `${name}/skus?currencyCode=USD`;
    const asked = skus.get(name) ?? pages<Sku>(fetcher, apiKey, `${path}&pageSize=5000`, "skus");
    skus.set(name, asked);
    return { from: `${BASE}/${path}`, list: await asked };
  }

  return async function readGcp(region: string, captured: string): Promise<PriceFile> {
    const regionName = REGION_NAMES[region];
    if (!regionName) throw new Error(`no name for the Google region ${region}`);
    const prices: Record<string, Price> = {};
    for (const [key, service, description, place, usageUnit, per, unit, what] of RULES) {
      const where = { region, eu: "europe", global: "global" }[place];
      const name = new RegExp(
        `^${description.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( in | [A-Z(]|$)`,
      );
      const { from, list } = await skusOf(service, key);
      const found = list.filter(
        (sku) =>
          sku.category.usageType === "OnDemand" &&
          sku.serviceRegions.includes(where) &&
          name.test(sku.description) &&
          sku.pricingInfo.at(-1)?.pricingExpression.usageUnit === usageUnit,
      );
      const sku = one(found, key, `Google ${region}`);
      const rates = sku.pricingInfo.at(-1)?.pricingExpression.tieredRates ?? [];
      const rate = firstPaidTier(
        rates,
        (r) => r.startUsageAmount ?? 0,
        (r) => amount(r.unitPrice),
        key,
        `Google ${region}`,
      );
      if (rate.unitPrice.currencyCode !== "USD") {
        throw new Error(`${key} in Google ${region}: answered in ${rate.unitPrice.currencyCode}`);
      }
      prices[key] = {
        price: Number((amount(rate.unitPrice) * per).toPrecision(10)),
        unit,
        what: what.replace("{region}", regionName),
        source: from,
        id: `SKU ${sku.skuId}: ${sku.description}`,
      };
    }
    return { cloud: "gcp", region, regionName, currency: "USD", captured, prices };
  };
}

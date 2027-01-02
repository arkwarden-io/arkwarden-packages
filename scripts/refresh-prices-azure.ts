/**
 * Azure list prices from the Retail Prices API, which needs no key. The API gives the price in the
 * asked currency itself, so nothing is converted here. A price is named by product, SKU and meter,
 * because each region has its own meter ids.
 */
import {
  type Fetch,
  firstPaidTier,
  get,
  type Price,
  type PriceFile,
} from "./refresh-prices-core.ts";

const BASE = "https://prices.azure.com/api/retail/prices";

/** Pounds for the United Kingdom, euros for the other regions in Europe. */
const REGIONS: Record<string, { name: string; currency: "GBP" | "EUR" }> = {
  uksouth: { name: "UK South", currency: "GBP" },
  ukwest: { name: "UK West", currency: "GBP" },
  northeurope: { name: "North Europe", currency: "EUR" },
  westeurope: { name: "West Europe", currency: "EUR" },
};

/**
 * Prices that Azure does not list in a region, as read on 2 January 2027: UK West sells no storage
 * with copies in three buildings (ZRS, GZRS). A match for one of them stops the run, so that the
 * entry is removed here and in the website's test.
 */
const NOT_SOLD: Record<string, string[]> = {
  ukwest: ["blob", "lake"].flatMap((store) =>
    ["zrs", "gzrs"].flatMap((copies) =>
      ["gb", "write", "read"].map((what) => `${store}_${copies}_${what}`),
    ),
  ),
};

type Rule = [
  key: string,
  product: string,
  sku: string,
  meter: string,
  measure: string,
  unit: string,
  what: string,
  /** A meter that has one price for many regions is listed under this name, not under a region. */
  at?: "Global" | "Zone 1",
];

const RULES: Rule[] = [
  [
    "blob_lrs_gb",
    "General Block Blob v2",
    "Hot LRS",
    "Hot LRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "File storage, hot, copies in one building, first 50 TB",
  ],
  [
    "blob_lrs_write",
    "General Block Blob v2",
    "Hot LRS",
    "Hot LRS Write Operations",
    "10K",
    "10,000 operations",
    "Adding files, one building",
  ],
  [
    "blob_lrs_read",
    "General Block Blob v2",
    "Hot LRS",
    "Hot Read Operations",
    "10K",
    "10,000 operations",
    "Reading files, one building",
  ],
  [
    "lake_lrs_gb",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot LRS",
    "Hot LRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "Data lake storage, hot, one building",
  ],
  [
    "lake_lrs_write",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot LRS",
    "Hot LRS Write Operations",
    "10K",
    "10,000 operations",
    "Data lake, adding files, one building",
  ],
  [
    "lake_lrs_read",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot LRS",
    "Hot LRS Read Operations",
    "10K",
    "10,000 operations",
    "Data lake, reading files, one building",
  ],
  [
    "blob_zrs_gb",
    "General Block Blob v2",
    "Hot ZRS",
    "Hot ZRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "File storage, hot, copies in three buildings, first 50 TB",
  ],
  [
    "blob_zrs_write",
    "General Block Blob v2",
    "Hot ZRS",
    "Hot ZRS Write Operations",
    "10K",
    "10,000 operations",
    "Adding files, three buildings",
  ],
  [
    "blob_zrs_read",
    "General Block Blob v2",
    "Hot ZRS",
    "Hot ZRS Read Operations",
    "10K",
    "10,000 operations",
    "Reading files, three buildings",
  ],
  [
    "lake_zrs_gb",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot ZRS",
    "Hot ZRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "Data lake storage, hot, three buildings",
  ],
  [
    "lake_zrs_write",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot ZRS",
    "Hot ZRS Write Operations",
    "10K",
    "10,000 operations",
    "Data lake, adding files, three buildings",
  ],
  [
    "lake_zrs_read",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot ZRS",
    "Hot ZRS Read Operations",
    "10K",
    "10,000 operations",
    "Data lake, reading files, three buildings",
  ],
  [
    "blob_gzrs_gb",
    "General Block Blob v2",
    "Hot GZRS",
    "Hot GZRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "File storage, hot, copies in three buildings and a second region, first 50 TB",
  ],
  [
    "blob_gzrs_write",
    "General Block Blob v2",
    "Hot GZRS",
    "Hot GZRS Write Operations",
    "10K",
    "10,000 operations",
    "Adding files, three buildings and a second region",
  ],
  [
    "blob_gzrs_read",
    "General Block Blob v2",
    "Hot GZRS",
    "Hot ZRS Read Operations",
    "10K",
    "10,000 operations",
    "Reading files, three buildings and a second region",
  ],
  [
    "lake_gzrs_gb",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot GZRS",
    "Hot GZRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "Data lake storage, hot, three buildings and a second region",
  ],
  [
    "lake_gzrs_write",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot GZRS",
    "Hot GZRS Write Operations",
    "10K",
    "10,000 operations",
    "Data lake, adding files, three buildings and a second region",
  ],
  [
    "lake_gzrs_read",
    "General Block Blob v2 Hierarchical Namespace",
    "Hot GZRS",
    "Hot GZRS Read Operations",
    "10K",
    "10,000 operations",
    "Data lake, reading files, three buildings and a second region",
  ],
  [
    "private_endpoint_hour",
    "Virtual Network Private Link",
    "Standard",
    "Standard Private Endpoint",
    "1 Hour",
    "hour",
    "Private address of a service in your network",
    "Global",
  ],
  [
    "logs_ingest_gb",
    "Log Analytics",
    "Analytics Logs",
    "Analytics Logs Data Ingestion",
    "1 GB",
    "GB",
    "Logs taken in (after the first 5 GB a month per billing account)",
  ],
  [
    "logs_keep_gb",
    "Log Analytics",
    "Analytics Logs",
    "Analytics Logs Data Retention",
    "1 GB/Month",
    "GB a month",
    "Logs kept past the included time",
  ],
  [
    "pg_B_Standard_B2s_hour",
    "Azure Database for PostgreSQL Flexible Server Burstable BS Series Compute",
    "B2S",
    "B2S",
    "1 Hour",
    "hour",
    "Database machine B2s (2 shared processors, 4 GB)",
  ],
  [
    "pg_GP_Standard_D2ds_v5_hour",
    "Azure Database for PostgreSQL Flexible Server General Purpose Ddsv5 Series Compute",
    "2 vCore",
    "vCore",
    "1 Hour",
    "hour",
    "Database machine D2ds v5 (2 processors, 8 GB)",
  ],
  [
    "pg_GP_Standard_D4ds_v5_hour",
    "Azure Database for PostgreSQL Flexible Server General Purpose Ddsv5 Series Compute",
    "4 vCore",
    "vCore",
    "1 Hour",
    "hour",
    "Database machine D4ds v5 (4 processors, 16 GB)",
  ],
  [
    "pg_MO_Standard_E2ds_v5_hour",
    "Azure Database for PostgreSQL Flexible Server Memory Optimized Edsv5 Series Compute",
    "2 vCore",
    "vCore",
    "1 Hour",
    "hour",
    "Database machine E2ds v5 (2 processors, 16 GB)",
  ],
  [
    "pg_storage_gb",
    "Azure Database for PostgreSQL Flex Server Storage",
    "Storage",
    "Storage Data Stored",
    "1 GB/Month",
    "GB a month",
    "Database storage",
  ],
  [
    "pg_backup_gb",
    "Azure Database for PostgreSQL Flexible Server Backup Storage",
    "Backup Storage LRS",
    "Backup Storage LRS Data Stored",
    "1 GB/Month",
    "GB a month",
    "Database backups beyond the free size",
  ],
  [
    "fn_ondemand_gbs",
    "Flex Consumption",
    "On Demand",
    "On Demand Execution Time",
    "1 GB Second",
    "GB-second",
    "Function running on demand",
  ],
  [
    "fn_ondemand_calls",
    "Flex Consumption",
    "On Demand",
    "On Demand Total Executions",
    "10",
    "10 requests",
    "Function requests on demand",
  ],
  [
    "fn_ready_gbs",
    "Flex Consumption",
    "Always Ready",
    "Always Ready Baseline",
    "1 GB Second",
    "GB-second",
    "Always ready copy, for existing",
  ],
  [
    "fn_ready_run_gbs",
    "Flex Consumption",
    "Always Ready",
    "Always Ready Execution Time",
    "1 GB Second",
    "GB-second",
    "Always ready copy, while running",
  ],
  [
    "fn_ready_calls",
    "Flex Consumption",
    "Always Ready",
    "Always Ready Total Executions",
    "10",
    "10 requests",
    "Requests on always ready copies",
  ],
  [
    "dns_private_zone_month",
    "Azure DNS",
    "Private",
    "Private Zone",
    "1",
    "zone a month",
    "Private DNS zone, first 25",
    "Zone 1",
  ],
  [
    "dns_public_zone_month",
    "Azure DNS",
    "Public",
    "Public Zone",
    "1",
    "zone a month",
    "Public DNS zone, first 25",
    "Zone 1",
  ],
  [
    "keyvault_rotation",
    "Key Vault",
    "Standard",
    "Automated Key Rotation",
    "1 Rotation",
    "rotation",
    "Automatic renewal of a key",
  ],
  [
    "nat_hour",
    "NAT Gateway",
    "Standard",
    "Standard Gateway",
    "1 Hour",
    "hour",
    "NAT gateway",
    "Global",
  ],
  [
    "nat_gb",
    "NAT Gateway",
    "Standard",
    "Standard Data Processed",
    "1 GB",
    "GB",
    "Data through the NAT gateway",
    "Global",
  ],
  [
    "public_ip_hour",
    "IP Addresses",
    "Standard",
    "Standard IPv4 Static Public IP",
    "1 Hour",
    "hour",
    "Public address, Standard, static",
  ],
  [
    "geo_copy_gb",
    "Storage - Bandwidth",
    "Geo-Replication v2",
    "Geo-Replication v2 Data Transfer",
    "1 GB",
    "GB",
    "Copying new data to the second region",
  ],
];

type Item = {
  currencyCode: string;
  retailPrice: number;
  tierMinimumUnits: number;
  armRegionName: string;
  meterId: string;
  meterName: string;
  productName: string;
  skuName: string;
  unitOfMeasure: string;
  type: string;
};

/**
 * Flex Consumption is read with the preview version of the API: without it, its prices in pounds and
 * euros are rounded to four decimals, which is 0. The preview rounds to six. That leaves one
 * significant figure for the always-ready baseline and for the request prices, so in euros the
 * baseline reads a few percent above what the dollar price comes to. Nothing is converted here, so
 * the API's figure is kept. Every other product is read without a version.
 */
const address = (currency: string, product: string, filter: string) =>
  `${BASE}?${product === "Flex Consumption" ? "api-version=2023-01-01-preview&" : ""}currencyCode='${currency}'&$filter=${encodeURIComponent(filter)}`;

async function list(fetcher: Fetch, currency: string, region: string, product: string) {
  const items: Item[] = [];
  let url: string | null = address(
    currency,
    product,
    `productName eq '${product}' and armRegionName eq '${region}' and priceType eq 'Consumption'`,
  );
  while (url) {
    // The next page is an address from the answer: only the price API is asked.
    if (new URL(url).origin !== new URL(BASE).origin) {
      throw new Error(`the Azure price API named another address for its next page`);
    }
    const page = (await (await get(fetcher, url)).json()) as {
      Items: Item[];
      NextPageLink: string | null;
    };
    items.push(...page.Items);
    url = page.NextPageLink;
  }
  return items;
}

export async function readAzure(
  fetcher: Fetch,
  region: string,
  captured: string,
): Promise<PriceFile> {
  const place = REGIONS[region];
  if (!place) throw new Error(`no name for the Azure region ${region}`);
  const asked = new Map<string, Promise<Item[]>>();
  const prices: Record<string, Price> = {};
  for (const [key, product, sku, meter, measure, unit, what, at] of RULES) {
    const where = at ?? region;
    const query = `${where}|${product}`;
    const items = asked.get(query) ?? list(fetcher, place.currency, where, product);
    asked.set(query, items);
    const found = (await items).filter(
      (item) =>
        item.type === "Consumption" &&
        item.armRegionName === where &&
        item.productName === product &&
        item.skuName === sku &&
        item.meterName === meter &&
        item.unitOfMeasure === measure,
    );
    if (NOT_SOLD[region]?.includes(key)) {
      if (found.length === 0) continue;
      throw new Error(
        `${key} in Azure ${region}: now listed, take it off the list of what is not sold`,
      );
    }
    const item = firstPaidTier(
      found,
      (i) => i.tierMinimumUnits,
      (i) => i.retailPrice,
      key,
      `Azure ${region}`,
    );
    if (item.currencyCode !== place.currency) {
      throw new Error(`${key} in Azure ${region}: answered in ${item.currencyCode}`);
    }
    const filter = `meterId eq '${item.meterId}' and armRegionName eq '${where}' and priceType eq 'Consumption'`;
    prices[key] = {
      price: item.retailPrice,
      unit,
      what,
      source: address(place.currency, product, filter),
      id: `meter ${item.meterId}: ${item.meterName}`,
    };
  }
  return {
    cloud: "azure",
    region,
    regionName: place.name,
    currency: place.currency,
    captured,
    prices,
  };
}

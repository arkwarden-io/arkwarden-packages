/**
 * Reads the price lists in `catalogue/prices/` again from the official price sources.
 *
 * Usage: `node scripts/refresh-prices.ts [--report <file>]`
 *
 * The lists of one cloud are written only when all of them could be read, so no list is ever half
 * new. Google needs a key in `GOOGLE_PRICES_API_KEY`; without it Google's lists are left as they
 * are, and the report says so. A failed cloud ends the run with code 1.
 */
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readAws } from "./refresh-prices-aws.ts";
import { readAzure } from "./refresh-prices-azure.ts";
import { type Cloud, type Fetch, isDue, type PriceFile, review } from "./refresh-prices-core.ts";
import { googleReader } from "./refresh-prices-gcp.ts";

/** The regions that the website's template form offers. */
export const REGIONS: Record<Cloud, string[]> = {
  aws: ["eu-west-2", "eu-west-1", "eu-central-1", "us-east-1"],
  azure: ["uksouth", "ukwest", "northeurope", "westeurope"],
  gcp: ["europe-west2", "europe-west1", "europe-west3", "us-central1"],
};

const NAMES: Record<Cloud, string> = { aws: "AWS", azure: "Azure", gcp: "Google Cloud" };

type Options = { dir: string; today: string; googleKey: string | undefined; fetcher: Fetch };

const existing = (path: string): PriceFile | undefined =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as PriceFile) : undefined;

const section = (title: string, lines: string[]) =>
  lines.length ? `## ${title}\n\n${lines.map((line) => `- ${line}`).join("\n")}\n` : "";

export async function refresh({ dir, today, googleKey, fetcher }: Options) {
  const wrong: string[] = [];
  const moved: string[] = [];
  const written: string[] = [];
  const unread: string[] = [];
  let failed = false;

  const readers: Record<Cloud, ((region: string) => Promise<PriceFile>) | undefined> = {
    aws: (region) => readAws(fetcher, region, today),
    azure: (region) => readAzure(fetcher, region, today),
    gcp: undefined,
  };
  if (googleKey) {
    const readGcp = googleReader(fetcher, googleKey);
    readers.gcp = (region) => readGcp(region, today);
  } else {
    unread.push(
      "Google Cloud was not read: the secret `GOOGLE_PRICES_API_KEY` is not set. Its lists are unchanged.",
    );
  }

  for (const cloud of Object.keys(REGIONS) as Cloud[]) {
    const read = readers[cloud];
    if (!read) continue;
    const lists: PriceFile[] = [];
    try {
      for (const region of REGIONS[cloud]) lists.push(await read(region));
    } catch (error) {
      failed = true;
      const why = error instanceof Error ? error.message : String(error);
      unread.push(`${NAMES[cloud]} was not read, and its lists are unchanged: ${why}`);
      continue;
    }
    for (const list of lists) {
      const name = `${list.cloud}-${list.region}.json`;
      const path = join(dir, name);
      const before = existing(path);
      const found = review(before, list);
      wrong.push(...found.wrong);
      moved.push(...found.moved);
      if (!isDue(before, list)) continue;
      // Written whole or not at all.
      writeFileSync(`${path}.new`, `${JSON.stringify(list, null, 2)}\n`);
      renameSync(`${path}.new`, path);
      written.push(name);
    }
  }

  const report = [
    "Price lists read from the official sources. Nothing here is merged by the job.\n",
    section("Looks wrong: check at the source before merging", wrong),
    section("Not read", unread),
    section("Prices that moved", moved),
    section("Lists written", written),
    moved.length === 0 && written.length > 0
      ? "No price moved: only the day of reading, or a description, is new.\n"
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { written, wrong, moved, unread, failed, report };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { report: { type: "string" } } });
  const result = await refresh({
    dir: fileURLToPath(new URL("../catalogue/prices/", import.meta.url)),
    today: new Date().toISOString().slice(0, 10),
    googleKey: process.env.GOOGLE_PRICES_API_KEY || undefined,
    fetcher: fetch,
  });
  console.log(result.report);
  if (values.report) writeFileSync(values.report, result.report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.report);
  }
  for (const line of result.unread) console.log(`::warning title=Price lists::${line}`);
  if (result.failed) process.exitCode = 1;
}

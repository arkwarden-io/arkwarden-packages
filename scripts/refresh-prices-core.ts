/**
 * What the three price sources share: the shape of a list, the rule that a key has exactly one
 * answer at its source, and what counts as a change that a person has to look at.
 */
export type Cloud = "aws" | "azure" | "gcp";

export type Price = { price: number; unit: string; what: string; source: string; id: string };

export type PriceFile = {
  cloud: Cloud;
  region: string;
  regionName: string;
  currency: "USD" | "GBP" | "EUR";
  captured: string;
  prices: Record<string, Price>;
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A price that moves by more than this share is pointed out. */
const MOVE_SHARE = 0.2;

/**
 * A list with no moved price is read again once it is older than this, so that only its day
 * changes. The website warns after 45 days and hides the figures after 90, and the job runs once
 * a month.
 */
const RENEW_AFTER_DAYS = 14;

export async function get(fetcher: Fetch, url: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetcher(url, init);
    if (response.ok) return response;
    const again = response.status === 429 || response.status >= 500;
    // The address never holds a key, so it can be printed.
    if (!again || attempt === 5) throw new Error(`${url} answered ${response.status}`);
    await new Promise((done) => setTimeout(done, attempt * 5000));
  }
}

/** The one match for a key. None, or more than one, is an error that names the key. */
export function one<T>(matches: T[], key: string, where: string): T {
  const [first, ...more] = matches;
  if (first === undefined) throw new Error(`${key} in ${where}: no match at the source`);
  if (more.length > 0) {
    throw new Error(`${key} in ${where}: ${matches.length} matches at the source`);
  }
  return first;
}

/**
 * The price of the first amount that costs something: a free amount each month is not subtracted,
 * and the larger amounts that cost less are not used. Where every amount is 0, that 0 is returned,
 * and the review points it out. An amount that is not a number of 0 or more stops the run: it is
 * never skipped over, and never written.
 */
export function firstPaidTier<T>(
  rows: T[],
  from: (row: T) => number,
  price: (row: T) => number,
  key: string,
  where: string,
): T {
  const unreadable = rows.some((row) => {
    const amount: unknown = price(row);
    return typeof amount !== "number" || !Number.isFinite(amount) || amount < 0;
  });
  // The source's own text is not repeated: the message goes into the pull request.
  if (unreadable) throw new Error(`${key} in ${where}: a price that cannot be read`);
  const paid = rows.filter((row) => price(row) > 0);
  const pool = paid.length > 0 ? paid : rows;
  const lowest = Math.min(...pool.map(from));
  return one(
    pool.filter((row) => from(row) === lowest),
    key,
    where,
  );
}

type Review = { moved: string[]; wrong: string[] };

/** What differs from the list that is there, and which of it looks wrong. */
export function review(before: PriceFile | undefined, after: PriceFile): Review {
  const moved: string[] = [];
  const wrong: string[] = [];
  const name = `${after.cloud} ${after.region}`;
  for (const [key, now] of Object.entries(after.prices)) {
    if (now.price === 0) wrong.push(`${name}: \`${key}\` is 0`);
    const was = before?.prices[key];
    if (!was) {
      if (before) moved.push(`${name}: \`${key}\` is new, ${now.price}`);
      continue;
    }
    if (was.unit !== now.unit) {
      wrong.push(`${name}: \`${key}\` changed its unit from ${was.unit} to ${now.unit}`);
    }
    if (was.price === now.price) continue;
    const line = `${name}: \`${key}\` ${was.price} to ${now.price} ${after.currency}`;
    moved.push(line);
    if (Math.abs(now.price - was.price) > was.price * MOVE_SHARE) {
      wrong.push(`${line}, more than ${MOVE_SHARE * 100}%`);
    }
  }
  for (const key of Object.keys(before?.prices ?? {})) {
    if (!(key in after.prices)) wrong.push(`${name}: \`${key}\` is no longer in the list`);
  }
  if (before && before.currency !== after.currency) {
    wrong.push(`${name}: the currency changed from ${before.currency} to ${after.currency}`);
  }
  return { moved, wrong };
}

/** Whether the file is to be written: something in it differs, or its day is due to be renewed. */
export function isDue(before: PriceFile | undefined, after: PriceFile): boolean {
  if (!before) return true;
  const content = ({ captured: _, ...rest }: PriceFile) => JSON.stringify(rest);
  const days = (Date.parse(after.captured) - Date.parse(before.captured)) / 86_400_000;
  return content(before) !== content(after) || days > RENEW_AFTER_DAYS;
}

import { basename, isAbsolute, normalize, resolve } from "node:path";

/** Lines a read returns when the call names no `limit`, for both agent read tools. */
export const DEFAULT_READ_LIMIT = 2000;

export type DiffLineRange = {
  startLine: number;
  endLine: number;
};

type DiffTocEntry = {
  filename: string;
  startLine: number;
  endLine: number;
};

type DiffCoverageFileBreakdown = {
  filename: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  coveredLines: number;
  coveredRanges: DiffLineRange[];
  unreadRanges: DiffLineRange[];
};

type DiffCoverageBreakdown = {
  totalLines: number;
  coveredLines: number;
  unreadLines: number;
  coveragePercent: number;
  coveredRanges: DiffLineRange[];
  unreadRanges: DiffLineRange[];
  files: DiffCoverageFileBreakdown[];
};

export type DiffCoverageState = {
  diffPath: string;
  totalLines: number;
  tocEntries: DiffTocEntry[];
  coveredRanges: DiffLineRange[];
  coveragePreflightRan: boolean;
  lastBreakdown?: string | undefined;
  /** the diff file's lines; with them, reads are credited from their output only */
  diffLines?: string[] | undefined;
  /** absolute paths of `cp` copies of the diff file, read like the diff file itself */
  aliasPaths?: string[] | undefined;
};

type ReadTarget = {
  path: string;
  offset?: number | undefined;
  limit?: number | undefined;
  startLine?: number | undefined;
  endLine?: number | undefined;
};

type OffsetBase = "zero" | "one";

export function countLines(params: { content: string }): number {
  const content = params.content;
  if (content.length === 0) return 0;
  return content.split("\n").length;
}

export function parseDiffTocEntries(params: { toc: string }): DiffTocEntry[] {
  const lines = params.toc.split("\n");
  const entries: DiffTocEntry[] = [];
  // production TOC lines (see formatFilesWithLineNumbers in checkout.ts) append
  // ` · diff-<sha256>` so the agent has the GitHub "Files Changed" anchor
  // precomputed. accept that suffix optionally so we also parse the shorter
  // shape used in tests and in reviewComments.
  for (const line of lines) {
    const match = line.match(/^- (.+) (?:→|->) lines (\d+)-(\d+)(?: · diff-[0-9a-f]+)?$/);
    if (!match) continue;
    const startLine = Number.parseInt(match[2]!, 10);
    const endLine = Number.parseInt(match[3]!, 10);
    if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) continue;
    entries.push({ filename: match[1]!, startLine, endLine });
  }
  return entries;
}

export function createDiffCoverageState(params: {
  diffPath: string;
  totalLines: number;
  toc: string;
  /** the diff file's text; pass it to credit reads from their output, through `recordDiffReadFromToolResult` */
  content?: string | undefined;
  previous?: DiffCoverageState | undefined;
}): DiffCoverageState {
  return {
    diffPath: params.diffPath,
    totalLines: params.totalLines,
    tocEntries: parseDiffTocEntries({ toc: params.toc }),
    coveredRanges: [],
    diffLines: params.content === undefined ? undefined : params.content.split("\n"),
    // carry forward across checkout_pr refreshes so the nudge stays "once per
    // review session". coveredRanges are intentionally not carried because
    // line numbers are tied to the previous diff's content.
    coveragePreflightRan: params.previous?.coveragePreflightRan ?? false,
  };
}

/**
 * Record a read call from its arguments, for a state that holds no diff content. Arguments say
 * what was asked for, not what came back: a call that failed or was cut short would count too.
 * With the content on the state this credits nothing, and `recordDiffReadFromToolResult`
 * credits the read from what it returned.
 */
export function recordDiffReadFromToolUse(params: {
  state: DiffCoverageState | undefined;
  toolName: string;
  input: unknown;
  cwd: string;
}): boolean {
  const state = params.state;
  if (!state || state.diffLines) return false;
  if (!isReadTool(params.toolName)) return false;
  const readTarget = extractReadTarget({ input: params.input });
  if (!readTarget) return false;

  const normalizedReadPath = normalizePath({ path: readTarget.path, cwd: params.cwd });
  const normalizedDiffPath = normalize(state.diffPath);
  if (normalizedReadPath !== normalizedDiffPath) return false;

  const range = resolveReadRange({
    totalLines: state.totalLines,
    offset: readTarget.offset,
    limit: readTarget.limit,
    startLine: readTarget.startLine,
    endLine: readTarget.endLine,
    offsetBase: resolveOffsetBase({ toolName: params.toolName }),
  });
  if (!range) return false;

  state.coveredRanges = mergeRanges({ ranges: state.coveredRanges, nextRange: range });
  return true;
}

export function getDiffCoverageBreakdown(params: {
  state: DiffCoverageState;
}): DiffCoverageBreakdown {
  const state = params.state;
  const coveredRanges = mergeRangesList({ ranges: state.coveredRanges });
  const unreadRanges = invertRanges({ totalLines: state.totalLines, coveredRanges });
  const coveredLines = countLinesInRanges({ ranges: coveredRanges });
  const unreadLines = Math.max(0, state.totalLines - coveredLines);
  const coveragePercent = state.totalLines
    ? Number(((coveredLines / state.totalLines) * 100).toFixed(2))
    : 100;

  const files: DiffCoverageFileBreakdown[] = [];
  for (const entry of state.tocEntries) {
    const fileRange: DiffLineRange = { startLine: entry.startLine, endLine: entry.endLine };
    const coveredInFile = intersectRangesWithRange({ ranges: coveredRanges, target: fileRange });
    const unreadInFile = intersectRangesWithRange({ ranges: unreadRanges, target: fileRange });
    const totalFileLines = Math.max(0, entry.endLine - entry.startLine + 1);
    const fileCoveredLines = countLinesInRanges({ ranges: coveredInFile });
    files.push({
      filename: entry.filename,
      startLine: entry.startLine,
      endLine: entry.endLine,
      totalLines: totalFileLines,
      coveredLines: fileCoveredLines,
      coveredRanges: coveredInFile,
      unreadRanges: unreadInFile,
    });
  }

  return {
    totalLines: state.totalLines,
    coveredLines,
    unreadLines,
    coveragePercent,
    coveredRanges,
    unreadRanges,
    files,
  };
}

export function renderDiffCoverageBreakdown(params: {
  diffPath: string;
  breakdown: DiffCoverageBreakdown;
}): string {
  const breakdown = params.breakdown;
  const lines: string[] = [];
  lines.push(`diff coverage report for \`${params.diffPath}\``);
  lines.push(
    `overall: ${breakdown.coveredLines}/${breakdown.totalLines} lines read (${breakdown.coveragePercent}%), unread: ${breakdown.unreadLines}`,
  );
  lines.push(`covered ranges: ${formatRanges({ ranges: breakdown.coveredRanges })}`);
  lines.push(`unread ranges: ${formatRanges({ ranges: breakdown.unreadRanges })}`);
  lines.push("");
  lines.push("per-file TOC coverage:");
  for (const file of breakdown.files) {
    const filePercent = file.totalLines
      ? Number(((file.coveredLines / file.totalLines) * 100).toFixed(2))
      : 100;
    lines.push(
      `- ${file.filename} (toc lines ${file.startLine}-${file.endLine}): ${file.coveredLines}/${file.totalLines} lines read (${filePercent}%)`,
    );
    lines.push(`  read: ${formatRanges({ ranges: file.coveredRanges })}`);
    lines.push(`  unread: ${formatRanges({ ranges: file.unreadRanges })}`);
  }
  return lines.join("\n");
}

function resolveOffsetBase(params: { toolName: string }): OffsetBase {
  const lower = params.toolName.toLowerCase();
  if (lower === "readfile" || lower.endsWith(".readfile")) {
    return "one";
  }
  return "zero";
}

function isReadTool(toolName: string): boolean {
  const lower = toolName.toLowerCase();
  if (lower === "read" || lower === "readfile") return true;
  if (lower.endsWith(".read") || lower.endsWith(".readfile")) return true;
  return false;
}

function extractReadTarget(params: { input: unknown }): ReadTarget | null {
  const inputRecord = asRecord(params.input);
  if (!inputRecord) return null;

  const direct = extractReadTargetFromRecord({ record: inputRecord });
  // an ambiguous outer call does not fall through to a nested object that reads cleanly
  if (direct === "ambiguous") return null;
  if (direct) return direct;

  const nestedCandidates = [inputRecord.args, inputRecord.params, inputRecord.input];
  for (const candidate of nestedCandidates) {
    const nestedRecord = asRecord(candidate);
    if (!nestedRecord) continue;
    const nested = extractReadTargetFromRecord({ record: nestedRecord });
    if (nested === "ambiguous") return null;
    if (nested) return nested;
  }

  return null;
}

/**
 * The path and range a read call names, `null` when it names no path, or `"ambiguous"` when it
 * names them in a way the real tool could read differently from this tracker.
 *
 * The tracker accepts several spellings of each argument because the hosts' read tools
 * differ, but it does not know which one the executed tool honours. Given `{ file_path:
 * "/other", path: <diff>, start_line: 1, end_line: 999999, limit: 1 }`, a tool could read
 * one line of `/other` while a fixed precedence here records the whole diff as read, which
 * is the approval this report exists to stop. So a call that names two different values for
 * one argument, or a line range together with `offset`/`limit`, is not counted.
 */
function extractReadTargetFromRecord(params: {
  record: Record<string, unknown>;
}): ReadTarget | "ambiguous" | null {
  const record = params.record;
  const path = single(
    ["path", "file_path", "filePath", "filepath", "file", "target_file"].map((key) =>
      readString({ value: record[key] }),
    ),
  );
  if (path.conflict) return "ambiguous";
  if (!path.value) return null;

  const offset = single([readNumber({ value: record.offset })]);
  const limit = single([readNumber({ value: record.limit })]);
  const startLine = single(
    ["start_line", "startLine", "line_start"].map((key) => readNumber({ value: record[key] })),
  );
  const endLine = single(
    ["end_line", "endLine", "line_end"].map((key) => readNumber({ value: record[key] })),
  );
  if (startLine.conflict || endLine.conflict) return "ambiguous";
  const hasLineRange = startLine.value !== undefined || endLine.value !== undefined;
  const hasWindow = offset.value !== undefined || limit.value !== undefined;
  if (hasLineRange && hasWindow) return "ambiguous";

  return {
    path: path.value,
    offset: offset.value,
    limit: limit.value,
    startLine: startLine.value,
    endLine: endLine.value,
  };
}

/** the one value among the spellings of an argument, and whether two of them disagree. */
function single<T>(values: (T | undefined)[]): { value: T | undefined; conflict: boolean } {
  const present = values.filter((value): value is T => value !== undefined);
  const first = present[0];
  return { value: first, conflict: present.some((value) => value !== first) };
}

function resolveReadRange(params: {
  totalLines: number;
  offset?: number | undefined;
  limit?: number | undefined;
  startLine?: number | undefined;
  endLine?: number | undefined;
  offsetBase: OffsetBase;
}): DiffLineRange | null {
  const totalLines = params.totalLines;
  if (totalLines <= 0) return null;

  if (params.startLine !== undefined || params.endLine !== undefined) {
    const rawStart = params.startLine ?? 1;
    const rawEnd = params.endLine ?? totalLines;
    const startLine = clampLine({ value: rawStart, totalLines });
    const endLine = clampLine({ value: rawEnd, totalLines });
    if (endLine < startLine) return null;
    return { startLine, endLine };
  }

  let startLine = 1;
  if (params.offset !== undefined) {
    if (params.offset >= 0) {
      const normalizedOffset =
        params.offsetBase === "zero" ? params.offset + 1 : params.offset === 0 ? 1 : params.offset;
      startLine = clampLine({ value: normalizedOffset, totalLines });
    } else {
      startLine = clampLine({ value: totalLines + params.offset + 1, totalLines });
    }
  }

  // A read with no `limit` is not a read to the end of the file: both agent read tools return
  // at most DEFAULT_READ_LIMIT lines then. Counting it as the whole file recorded one bare read
  // of a 9,000-line diff as 100% coverage, which is the approval this report exists to stop.
  const limit = params.limit ?? DEFAULT_READ_LIMIT;
  if (limit <= 0) return null;
  const endLine = clampLine({ value: startLine + limit - 1, totalLines });

  if (endLine < startLine) return null;
  return { startLine, endLine };
}

function normalizePath(params: { path: string; cwd: string }): string {
  if (isAbsolute(params.path)) return normalize(params.path);
  return normalize(resolve(params.cwd, params.path));
}

function mergeRanges(params: {
  ranges: DiffLineRange[];
  nextRange: DiffLineRange;
}): DiffLineRange[] {
  return mergeRangesList({ ranges: [...params.ranges, params.nextRange] });
}

function mergeRangesList(params: { ranges: DiffLineRange[] }): DiffLineRange[] {
  if (params.ranges.length === 0) return [];
  const sorted = [...params.ranges].sort((a, b) => a.startLine - b.startLine);
  const merged: DiffLineRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push({ startLine: range.startLine, endLine: range.endLine });
      continue;
    }
    if (range.startLine <= last.endLine + 1) {
      if (range.endLine > last.endLine) {
        last.endLine = range.endLine;
      }
      continue;
    }
    merged.push({ startLine: range.startLine, endLine: range.endLine });
  }
  return merged;
}

function invertRanges(params: {
  totalLines: number;
  coveredRanges: DiffLineRange[];
}): DiffLineRange[] {
  if (params.totalLines <= 0) return [];
  if (params.coveredRanges.length === 0) {
    return [{ startLine: 1, endLine: params.totalLines }];
  }

  const unread: DiffLineRange[] = [];
  let cursor = 1;
  for (const range of params.coveredRanges) {
    if (cursor < range.startLine) {
      unread.push({ startLine: cursor, endLine: range.startLine - 1 });
    }
    cursor = Math.max(cursor, range.endLine + 1);
  }
  if (cursor <= params.totalLines) {
    unread.push({ startLine: cursor, endLine: params.totalLines });
  }
  return unread;
}

function intersectRangesWithRange(params: {
  ranges: DiffLineRange[];
  target: DiffLineRange;
}): DiffLineRange[] {
  const intersections: DiffLineRange[] = [];
  for (const range of params.ranges) {
    if (range.endLine < params.target.startLine) continue;
    if (range.startLine > params.target.endLine) continue;
    const startLine = Math.max(range.startLine, params.target.startLine);
    const endLine = Math.min(range.endLine, params.target.endLine);
    if (endLine >= startLine) {
      intersections.push({ startLine, endLine });
    }
  }
  return intersections;
}

export function countLinesInRanges(params: { ranges: DiffLineRange[] }): number {
  let total = 0;
  for (const range of params.ranges) {
    total += range.endLine - range.startLine + 1;
  }
  return total;
}

function formatRanges(params: { ranges: DiffLineRange[] }): string {
  if (params.ranges.length === 0) return "none";
  return params.ranges.map((range) => `${range.startLine}-${range.endLine}`).join(", ");
}

function clampLine(params: { value: number; totalLines: number }): number {
  if (params.value < 1) return 1;
  if (params.value > params.totalLines) return params.totalLines;
  return params.value;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

function readString(params: { value: unknown }): string | undefined {
  if (typeof params.value === "string") return params.value;
  return undefined;
}

function readNumber(params: { value: unknown }): number | undefined {
  if (typeof params.value === "number" && Number.isFinite(params.value)) return params.value;
  if (typeof params.value === "string") {
    const parsed = Number.parseInt(params.value, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

// -- reads matched on what the call returned ---------------------------------------------
//
// A call's arguments are not evidence of what the agent saw: a read can fail or be cut short,
// and a shell's output is capped, filtered and reformatted on the way back (`cat -n` gutters,
// `tr -s` or `sed -E` squeezing, `head`/`tail`). A call counts when it names the diff file
// (in a shell also through a glob that matches it, or through a `cp` copy of it) and its output
// contains a run of lines that match consecutive lines of the diff once whitespace and any
// line-number gutter are ignored.

/** Fewest consecutive matching lines that count as a read, unless the output is shorter. */
const MIN_MATCH_RUN = 3;
/** A run shorter than this many non-space characters is too generic (`}`, `)`) to count. */
const MIN_MATCH_CHARS = 8;
/** Copies of the diff file tracked per review. */
const MAX_ALIAS_PATHS = 20;

type DiffLineIndex = {
  /** non-blank diff lines in file order, by 1-based line number */
  entries: { line: number; key: string }[];
  /** squeezed line text to its positions in `entries` */
  byKey: Map<string, number[]>;
};

const diffLineIndexes = new WeakMap<DiffCoverageState, DiffLineIndex>();

/**
 * Record the lines of the diff file that a read or shell call returned, from the call's own
 * output. Returns true when it credited at least one line. Needs the diff content on the state
 * (see `createDiffCoverageState`); without it, nothing is credited. Do not pass the output of a
 * failed call. A `cp` of the diff file is remembered so that a later read of the copy counts too.
 */
export function recordDiffReadFromToolResult(params: {
  state: DiffCoverageState | undefined;
  toolName: string;
  input: unknown;
  output: unknown;
  cwd: string;
}): boolean {
  const state = params.state;
  if (!state?.diffLines) return false;
  const ranges = isReadTool(params.toolName)
    ? readToolRanges({ ...params, state })
    : isShellTool(params.toolName)
      ? shellRanges({ ...params, state })
      : [];
  for (const range of ranges) {
    state.coveredRanges = mergeRanges({ ranges: state.coveredRanges, nextRange: range });
  }
  return ranges.length > 0;
}

/** What a read tool returned, limited to the lines it asked for. */
function readToolRanges(params: {
  state: DiffCoverageState;
  toolName: string;
  input: unknown;
  output: unknown;
  cwd: string;
}): DiffLineRange[] {
  const { state, output } = params;
  const target = extractReadTarget({ input: params.input });
  if (!target || typeof output !== "string") return [];
  const path = normalizePath({ path: target.path, cwd: params.cwd });
  if (path !== normalize(state.diffPath) && !state.aliasPaths?.includes(path)) return [];
  const asked = resolveReadRange({
    totalLines: state.totalLines,
    offset: target.offset,
    limit: target.limit,
    startLine: target.startLine,
    endLine: target.endLine,
    offsetBase: resolveOffsetBase({ toolName: params.toolName }),
  });
  if (!asked) return [];
  // hosts disagree on whether `offset` counts from 0 or 1; the output settles which line it was
  const window = { startLine: Math.max(1, asked.startLine - 1), endLine: asked.endLine };
  const matched = matchOutputToDiff({
    state,
    output,
    minRun: Math.min(MIN_MATCH_RUN, asked.endLine - asked.startLine + 1),
  });
  const isBlank = (line: number) => lineKey(state.diffLines?.[line - 1] ?? "") === "";
  return intersectRangesWithRange({ ranges: matched, target: window }).map((range) => {
    // blank lines carry nothing to match, so those next to a matched run were read with it
    let { startLine, endLine } = range;
    while (startLine > window.startLine && isBlank(startLine - 1)) startLine--;
    while (endLine < window.endLine && isBlank(endLine + 1)) endLine++;
    return { startLine, endLine };
  });
}

function shellRanges(params: {
  state: DiffCoverageState;
  input: unknown;
  output: unknown;
  cwd: string;
}): DiffLineRange[] {
  const state = params.state;
  const command = extractShellCommand({ input: params.input });
  if (!command) return [];

  const diffPaths = [normalize(state.diffPath), ...(state.aliasPaths ?? [])];
  const stages = splitShellStages({ command });
  noteCopiesOfDiff({ state, stages, diffPaths, cwd: params.cwd });

  const named = stages.some((stage) =>
    stage.some((token) => namesDiffFile({ token, diffPaths, cwd: params.cwd })),
  );
  if (!named || typeof params.output !== "string") return [];

  return matchOutputToDiff({ state, output: params.output });
}

function isShellTool(toolName: string): boolean {
  const lower = toolName.toLowerCase();
  return /(^|[^a-z])(bash|shell)$/.test(lower);
}

function extractShellCommand(params: { input: unknown }): string | undefined {
  const record = asRecord(params.input);
  if (!record) return undefined;
  const direct = readString({ value: record.command }) ?? readString({ value: record.cmd });
  if (direct) return direct;
  for (const candidate of [record.args, record.params, record.input]) {
    const nested = asRecord(candidate);
    const value = nested
      ? (readString({ value: nested.command }) ?? readString({ value: nested.cmd }))
      : undefined;
    if (value) return value;
  }
  return undefined;
}

/** The words of each command in a pipeline or `&&`/`;` chain, quotes removed. */
function splitShellStages(params: { command: string }): string[][] {
  const stages: string[][] = [];
  for (const part of params.command.split(/\|\|?|&&?|;|\n/)) {
    const tokens = (part.match(/"[^"]*"|'[^']*'|[^\s<>()]+/g) ?? []).map((token) =>
      token.replace(/^(["'])(.*)\1$/, "$2"),
    );
    if (tokens.length > 0) stages.push(tokens);
  }
  return stages;
}

function namesDiffFile(params: { token: string; diffPaths: string[]; cwd: string }): boolean {
  const token = params.token;
  if (token.startsWith("-") || token.includes("$") || token.includes("`")) return false;
  const resolved = normalizePath({ path: token, cwd: params.cwd });
  if (params.diffPaths.includes(resolved)) return true;
  if (!/[*?[{]/.test(token)) return false;
  const pattern = globToRegExp({ glob: resolved });
  return params.diffPaths.some((path) => pattern.test(path));
}

function noteCopiesOfDiff(params: {
  state: DiffCoverageState;
  stages: string[][];
  diffPaths: string[];
  cwd: string;
}): void {
  for (const stage of params.stages) {
    if (stage[0] !== "cp") continue;
    const operands = stage.slice(1).filter((token) => !token.startsWith("-"));
    if (operands.length !== 2) continue;
    const [source, dest] = operands as [string, string];
    if (!namesDiffFile({ token: source, diffPaths: params.diffPaths, cwd: params.cwd })) continue;
    if (/[*?[{$`~]/.test(dest)) continue;
    let target = normalizePath({ path: dest, cwd: params.cwd });
    if (dest.endsWith("/")) target = normalize(`${target}/${basename(params.state.diffPath)}`);
    const aliases = params.state.aliasPaths ?? [];
    if (aliases.length >= MAX_ALIAS_PATHS || aliases.includes(target)) continue;
    params.state.aliasPaths = [...aliases, target];
  }
}

/** `*` and `?` stay within one path segment; `{a,b}` and `[...]` behave as in a shell. */
function globToRegExp(params: { glob: string }): RegExp {
  let source = "";
  let braceDepth = 0;
  const glob = params.glob;
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === "*") {
      while (glob[i + 1] === "*") i++;
      source += "[^/]*";
    } else if (char === "?") source += "[^/]";
    else if (char === "[") {
      const close = glob.indexOf("]", i + 2);
      if (close === -1) source += "\\[";
      else {
        const body = glob
          .slice(i + 1, close)
          .replace(/^!/, "^")
          .replace(/\\/g, "\\\\");
        source += `[${body}]`;
        i = close;
      }
    } else if (char === "{") {
      braceDepth++;
      source += "(?:";
    } else if (char === "}" && braceDepth > 0) {
      braceDepth--;
      source += ")";
    } else if (char === "," && braceDepth > 0) source += "|";
    else source += char.replace(/[\\^$.|+()\]]/g, "\\$&");
  }
  source += ")".repeat(braceDepth);
  return new RegExp(`^${source}$`);
}

/** Text with every run of whitespace gone: `tr -s`, `sed -E` trimming and indent changes agree. */
function lineKey(line: string): string {
  return line.replace(/\s+/g, "");
}

/** `cat -n`, `grep -n` and read-tool line-number prefixes; diff lines never start with a digit. */
function stripGutter(line: string): string {
  return line.replace(/^\s*\d+[:\t→| ]/, "");
}

function getDiffLineIndex(params: { state: DiffCoverageState }): DiffLineIndex {
  const cached = diffLineIndexes.get(params.state);
  if (cached) return cached;
  const entries: DiffLineIndex["entries"] = [];
  const byKey = new Map<string, number[]>();
  for (const [index, line] of (params.state.diffLines ?? []).entries()) {
    const key = lineKey(line);
    if (key.length === 0) continue;
    const position = entries.length;
    entries.push({ line: index + 1, key });
    const positions = byKey.get(key);
    if (positions) positions.push(position);
    else byKey.set(key, [position]);
  }
  const built = { entries, byKey };
  diffLineIndexes.set(params.state, built);
  return built;
}

/**
 * Ranges of the diff whose lines appear, in order, in `output`. A run of identical text found
 * in several places counts at each of them: the agent has seen that text.
 */
function matchOutputToDiff(params: {
  state: DiffCoverageState;
  output: string;
  minRun?: number | undefined;
}): DiffLineRange[] {
  const { entries, byKey } = getDiffLineIndex({ state: params.state });
  const out: { raw: string; stripped: string }[] = [];
  for (const line of params.output.split("\n")) {
    const raw = lineKey(line);
    const stripped = lineKey(stripGutter(line));
    // blank, or a blank line with its gutter: it must not break the run around it
    if (raw.length === 0 || stripped.length === 0) continue;
    out.push({ raw, stripped });
  }
  const ranges: DiffLineRange[] = [];
  const minRun = Math.min(params.minRun ?? MIN_MATCH_RUN, out.length);
  let j = 0;
  while (j < out.length) {
    let longest = 0;
    for (const field of ["raw", "stripped"] as const) {
      const starts = byKey.get(out[j]![field]);
      if (!starts) continue;
      for (const start of starts) {
        let length = 0;
        let chars = 0;
        while (
          j + length < out.length &&
          start + length < entries.length &&
          (out[j + length]!.raw === entries[start + length]!.key ||
            out[j + length]!.stripped === entries[start + length]!.key)
        ) {
          chars += entries[start + length]!.key.length;
          length++;
        }
        if (length < minRun || chars < MIN_MATCH_CHARS) continue;
        ranges.push({
          startLine: entries[start]!.line,
          endLine: entries[start + length - 1]!.line,
        });
        longest = Math.max(longest, length);
      }
    }
    j += Math.max(1, longest);
  }
  return ranges;
}

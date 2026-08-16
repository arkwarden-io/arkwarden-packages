export type {
  DiffCoverageBreakdown,
  DiffCoverageFileBreakdown,
  DiffCoverageState,
  DiffLineRange,
  DiffTocEntry,
} from "./diffCoverage.ts";
export {
  countLines,
  countLinesInRanges,
  createDiffCoverageState,
  getDiffCoverageBreakdown,
  parseDiffTocEntries,
  recordDiffReadFromToolUse,
  renderDiffCoverageBreakdown,
} from "./diffCoverage.ts";

export type { ComputeIncrementalDiffParams, ShellExec } from "./rangeDiff.ts";
export { computeIncrementalDiff, postProcessRangeDiff } from "./rangeDiff.ts";

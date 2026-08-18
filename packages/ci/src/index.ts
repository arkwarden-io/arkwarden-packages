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
export * from "./gitAuth.ts";
export * from "./gitAuthServer.ts";
export * from "./progressComment.ts";
export type { ComputeIncrementalDiffParams, ShellExec } from "./rangeDiff.ts";
export { computeIncrementalDiff, postProcessRangeDiff } from "./rangeDiff.ts";

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  countLines,
  countLinesInRanges,
  createDiffCoverageState,
  DEFAULT_READ_LIMIT,
  type DiffCoverageState,
  getDiffCoverageBreakdown,
  parseDiffTocEntries,
  recordDiffReadFromToolResult,
  recordDiffReadFromToolUse,
  renderDiffCoverageBreakdown,
} from "./diffCoverage.ts";

const diffPath = "/tmp/pr-1.diff";
const toc = `## Files (2)
- src/a.ts → lines 5-10
- yarn.lock → lines 12-20

---
`;

describe("diff coverage line checker", () => {
  it("treats Read offsets as zero based", () => {
    const state = createDiffCoverageState({
      diffPath,
      totalLines: 30,
      toc,
    });

    const tracked = recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: {
        filePath: diffPath,
        offset: 0,
        limit: 3,
      },
      cwd: "/",
    });

    expect(tracked).toBe(true);
    const breakdown = getDiffCoverageBreakdown({ state });
    expect(breakdown.coveredRanges).toEqual([{ startLine: 1, endLine: 3 }]);
  });

  it("treats ReadFile offsets as one based", () => {
    const state = createDiffCoverageState({
      diffPath,
      totalLines: 30,
      toc,
    });

    const tracked = recordDiffReadFromToolUse({
      state,
      toolName: "ReadFile",
      input: {
        path: diffPath,
        offset: 1,
        limit: 2,
      },
      cwd: "/",
    });

    expect(tracked).toBe(true);
    const breakdown = getDiffCoverageBreakdown({ state });
    expect(breakdown.coveredRanges).toEqual([{ startLine: 1, endLine: 2 }]);
  });

  describe("a call whose arguments the tracker and the tool could read differently", () => {
    const record = (input: Record<string, unknown>, toolName = "Read") => {
      const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
      const tracked = recordDiffReadFromToolUse({ state, toolName, input, cwd: "/" });
      return { tracked, covered: getDiffCoverageBreakdown({ state }).coveredLines };
    };

    it("does not count a call that names two different paths", () => {
      // the tool reads `/other`, the tracker's own precedence would pick `path`
      expect(
        record({ file_path: "/other", path: diffPath, start_line: 1, end_line: 999999 }),
      ).toEqual({ tracked: false, covered: 0 });
      expect(record({ filePath: diffPath, file: "/other" })).toEqual({
        tracked: false,
        covered: 0,
      });
    });

    it("does not count a call that mixes a line range with offset and limit", () => {
      // the tool reads one line, the tracker would take the whole diff
      expect(record({ file_path: diffPath, start_line: 1, end_line: 999999, limit: 1 })).toEqual({
        tracked: false,
        covered: 0,
      });
      expect(record({ path: diffPath, offset: 1, limit: 1, endLine: 30 }, "ReadFile")).toEqual({
        tracked: false,
        covered: 0,
      });
    });

    it("does not count a call whose spellings of the same argument disagree", () => {
      expect(record({ path: diffPath, start_line: 1, startLine: 20, end_line: 25 }).tracked).toBe(
        false,
      );
    });

    it("does not look in a nested object once the outer one is ambiguous", () => {
      expect(
        record({ file_path: "/other", path: diffPath, args: { path: diffPath, limit: 30 } })
          .tracked,
      ).toBe(false);
    });

    it("still counts the same value given under two spellings", () => {
      expect(record({ file_path: diffPath, path: diffPath, offset: 0, limit: 3 })).toEqual({
        tracked: true,
        covered: 3,
      });
    });
  });

  it("supports negative offsets from file end", () => {
    const state = createDiffCoverageState({
      diffPath,
      totalLines: 30,
      toc,
    });

    const tracked = recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: {
        path: diffPath,
        offset: -2,
        limit: 2,
      },
      cwd: "/",
    });

    expect(tracked).toBe(true);
    const breakdown = getDiffCoverageBreakdown({ state });
    expect(breakdown.coveredRanges).toEqual([{ startLine: 29, endLine: 30 }]);
  });

  it("parses TOC lines that include the ` · diff-<sha256>` anchor emitted by checkout_pr", () => {
    const productionToc = `## Files (2)
- src/format.ts → lines 9-32 · diff-41c7b3ac268a3a1ae5c7be92f1230f600013b7170e44a693570ccbdb183ea36b
- test/math.test.ts → lines 81-93 · diff-44b3f515a5c787743d239052db11d740d691e8bef711c2427bb2b9752a4103a9

---
`;
    const entries = parseDiffTocEntries({ toc: productionToc });
    expect(entries).toEqual([
      { filename: "src/format.ts", startLine: 9, endLine: 32 },
      { filename: "test/math.test.ts", startLine: 81, endLine: 93 },
    ]);
  });

  it("carries forward coveragePreflightRan from a previous state across checkout refreshes", () => {
    const previous = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    previous.coveragePreflightRan = true;
    previous.coveredRanges = [{ startLine: 5, endLine: 10 }];

    const next = createDiffCoverageState({ diffPath, totalLines: 50, toc, previous });

    expect(next.coveragePreflightRan).toBe(true);
    // coveredRanges are tied to the previous diff content and must not leak forward
    expect(next.coveredRanges).toEqual([]);
    expect(next.totalLines).toBe(50);
  });

  it("defaults coveragePreflightRan to false when no previous state is provided", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    expect(state.coveragePreflightRan).toBe(false);
  });

  it("computes per-file unread ranges from tracked reads", () => {
    const state = createDiffCoverageState({
      diffPath,
      totalLines: 30,
      toc,
    });

    recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: {
        path: diffPath,
        start_line: 5,
        end_line: 6,
      },
      cwd: "/",
    });

    recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: {
        path: diffPath,
        start_line: 12,
        end_line: 14,
      },
      cwd: "/",
    });

    const breakdown = getDiffCoverageBreakdown({ state });
    const [firstFile, secondFile] = breakdown.files;

    expect(firstFile?.filename).toBe("src/a.ts");
    expect(firstFile?.coveredRanges).toEqual([{ startLine: 5, endLine: 6 }]);
    expect(firstFile?.unreadRanges).toEqual([{ startLine: 7, endLine: 10 }]);

    expect(secondFile?.filename).toBe("yarn.lock");
    expect(secondFile?.coveredRanges).toEqual([{ startLine: 12, endLine: 14 }]);
    expect(secondFile?.unreadRanges).toEqual([{ startLine: 15, endLine: 20 }]);
  });

  it("counts lines including a trailing empty segment, and zero for empty content", () => {
    expect(countLines({ content: "" })).toBe(0);
    expect(countLines({ content: "one" })).toBe(1);
    expect(countLines({ content: "one\ntwo\n" })).toBe(3);
  });

  it("sums lines across ranges", () => {
    expect(countLinesInRanges({ ranges: [] })).toBe(0);
    expect(
      countLinesInRanges({
        ranges: [
          { startLine: 1, endLine: 3 },
          { startLine: 10, endLine: 10 },
        ],
      }),
    ).toBe(4);
  });

  it("ignores tool uses when no state exists or the tool is not a read", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    const input = { path: diffPath };

    expect(recordDiffReadFromToolUse({ state: undefined, toolName: "Read", input, cwd: "/" })).toBe(
      false,
    );
    expect(recordDiffReadFromToolUse({ state, toolName: "Grep", input, cwd: "/" })).toBe(false);
    expect(recordDiffReadFromToolUse({ state, toolName: "Readme", input, cwd: "/" })).toBe(false);
    expect(state.coveredRanges).toEqual([]);
  });

  it("accepts namespaced read tool names", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "mcp.fs.Read",
        input: { path: diffPath },
        cwd: "/",
      }),
    ).toBe(true);
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "fs.ReadFile",
        input: { path: diffPath },
        cwd: "/",
      }),
    ).toBe(true);
  });

  it("ignores reads of other files and malformed inputs", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });

    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { path: "/tmp/other.diff" },
        cwd: "/",
      }),
    ).toBe(false);
    expect(recordDiffReadFromToolUse({ state, toolName: "Read", input: null, cwd: "/" })).toBe(
      false,
    );
    expect(recordDiffReadFromToolUse({ state, toolName: "Read", input: ["array"], cwd: "/" })).toBe(
      false,
    );
    expect(
      recordDiffReadFromToolUse({ state, toolName: "Read", input: { limit: 3 }, cwd: "/" }),
    ).toBe(false);
    expect(
      recordDiffReadFromToolUse({ state, toolName: "Read", input: { path: 42 }, cwd: "/" }),
    ).toBe(false);
    // nested wrapper present but carrying no path
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { args: { offset: 1 } },
        cwd: "/",
      }),
    ).toBe(false);
  });

  it("resolves relative read paths against cwd", () => {
    // anchor on the real cwd so the drive-letter resolution on Windows
    // matches what `resolve` produces for the relative path
    const cwd = process.cwd();
    const state = createDiffCoverageState({
      diffPath: join(cwd, "pr-1.diff"),
      totalLines: 10,
      toc: "",
    });
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { file_path: "pr-1.diff" },
        cwd,
      }),
    ).toBe(true);
    expect(state.coveredRanges).toEqual([{ startLine: 1, endLine: 10 }]);
  });

  it("extracts read targets from nested args/params/input wrappers", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });

    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { args: { filepath: diffPath, offset: "4", limit: "2" } },
        cwd: "/",
      }),
    ).toBe(true);
    expect(state.coveredRanges).toEqual([{ startLine: 5, endLine: 6 }]);

    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { params: { target_file: diffPath, line_start: 20, line_end: 21 } },
        cwd: "/",
      }),
    ).toBe(true);
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { input: { file: diffPath, startLine: 25, endLine: 26 } },
        cwd: "/",
      }),
    ).toBe(true);
    expect(state.coveredRanges).toEqual([
      { startLine: 5, endLine: 6 },
      { startLine: 20, endLine: 21 },
      { startLine: 25, endLine: 26 },
    ]);
  });

  it("rejects unusable ranges: zero-line files, non-positive limits, inverted bounds", () => {
    const empty = createDiffCoverageState({ diffPath, totalLines: 0, toc: "" });
    expect(
      recordDiffReadFromToolUse({
        state: empty,
        toolName: "Read",
        input: { path: diffPath },
        cwd: "/",
      }),
    ).toBe(false);

    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { path: diffPath, limit: 0 },
        cwd: "/",
      }),
    ).toBe(false);
    expect(
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { path: diffPath, start_line: 9, end_line: 4 },
        cwd: "/",
      }),
    ).toBe(false);
    expect(state.coveredRanges).toEqual([]);
  });

  it("clamps start/end lines and offsets to the file bounds", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: { path: diffPath, start_line: -5, end_line: 99 },
      cwd: "/",
    });
    expect(state.coveredRanges).toEqual([{ startLine: 1, endLine: 30 }]);

    const offsetState = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({
      state: offsetState,
      toolName: "Read",
      input: { path: diffPath, offset: 28, limit: 50 },
      cwd: "/",
    });
    expect(offsetState.coveredRanges).toEqual([{ startLine: 29, endLine: 30 }]);
  });

  it("defaults missing start/end bounds and ignores unparseable numeric strings", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    // only end_line: start defaults to 1
    recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: { path: diffPath, end_line: 3 },
      cwd: "/",
    });
    expect(state.coveredRanges).toEqual([{ startLine: 1, endLine: 3 }]);

    // only start_line: end defaults to the last line
    const tail = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({
      state: tail,
      toolName: "Read",
      input: { path: diffPath, start_line: 28 },
      cwd: "/",
    });
    expect(tail.coveredRanges).toEqual([{ startLine: 28, endLine: 30 }]);

    // a non-numeric offset string is dropped → whole-file read
    const garbage = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({
      state: garbage,
      toolName: "Read",
      input: { path: diffPath, offset: "not-a-number" },
      cwd: "/",
    });
    expect(garbage.coveredRanges).toEqual([{ startLine: 1, endLine: 30 }]);
  });

  it("treats a zero ReadFile offset as line one", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({
      state,
      toolName: "ReadFile",
      input: { path: diffPath, offset: 0, limit: 2 },
      cwd: "/",
    });
    expect(state.coveredRanges).toEqual([{ startLine: 1, endLine: 2 }]);
  });

  it("merges adjacent and overlapping covered ranges", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    for (const [start, end] of [
      [5, 8],
      [9, 12],
      [7, 10],
      [20, 22],
    ]) {
      recordDiffReadFromToolUse({
        state,
        toolName: "Read",
        input: { path: diffPath, start_line: start, end_line: end },
        cwd: "/",
      });
    }
    expect(state.coveredRanges).toEqual([
      { startLine: 5, endLine: 12 },
      { startLine: 20, endLine: 22 },
    ]);
  });

  it("reports 100% coverage for an empty diff", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 0, toc: "" });
    const breakdown = getDiffCoverageBreakdown({ state });
    expect(breakdown.coveragePercent).toBe(100);
    expect(breakdown.unreadRanges).toEqual([]);
    expect(breakdown.coveredLines).toBe(0);
  });

  it("skips TOC lines that do not match the entry shape", () => {
    expect(parseDiffTocEntries({ toc: "## Files\nrandom\n- broken → lines x-y\n" })).toEqual([]);
  });

  it("renders the human-readable breakdown including none-markers and per-file percents", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    const unread = renderDiffCoverageBreakdown({
      diffPath,
      breakdown: getDiffCoverageBreakdown({ state }),
    });
    expect(unread).toContain(`diff coverage report for \`${diffPath}\``);
    expect(unread).toContain("overall: 0/30 lines read (0%), unread: 30");
    expect(unread).toContain("covered ranges: none");
    expect(unread).toContain("unread ranges: 1-30");
    expect(unread).toContain("- src/a.ts (toc lines 5-10): 0/6 lines read (0%)");

    recordDiffReadFromToolUse({
      state,
      toolName: "Read",
      input: { path: diffPath, start_line: 5, end_line: 10 },
      cwd: "/",
    });
    const partial = renderDiffCoverageBreakdown({
      diffPath,
      breakdown: getDiffCoverageBreakdown({ state }),
    });
    expect(partial).toContain("overall: 6/30 lines read (20%), unread: 24");
    expect(partial).toContain("- src/a.ts (toc lines 5-10): 6/6 lines read (100%)");
    expect(partial).toContain("  read: 5-10");
    expect(partial).toContain("  unread: none");
  });

  it("renders 100% for zero-length TOC file entries", () => {
    const zeroToc = "- empty.ts → lines 5-4\n";
    const state = createDiffCoverageState({ diffPath, totalLines: 10, toc: zeroToc });
    const rendered = renderDiffCoverageBreakdown({
      diffPath,
      breakdown: getDiffCoverageBreakdown({ state }),
    });
    expect(rendered).toContain("- empty.ts (toc lines 5-4): 0/0 lines read (100%)");
  });
});

describe("a read with no limit", () => {
  it("is credited with the default read limit, not the whole file", () => {
    const lines = 9000;
    const state = createDiffCoverageState({ diffPath, totalLines: lines, toc });
    recordDiffReadFromToolUse({ state, toolName: "Read", input: { path: diffPath }, cwd: "/" });
    const breakdown = getDiffCoverageBreakdown({ state });
    expect(breakdown.coveredLines).toBe(DEFAULT_READ_LIMIT);
    expect(breakdown.unreadLines).toBe(lines - DEFAULT_READ_LIMIT);
  });

  it("still credits a short file whole", () => {
    const state = createDiffCoverageState({ diffPath, totalLines: 30, toc });
    recordDiffReadFromToolUse({ state, toolName: "Read", input: { path: diffPath }, cwd: "/" });
    expect(getDiffCoverageBreakdown({ state }).unreadLines).toBe(0);
  });
});

describe("shell reads credited from their output", () => {
  const row = (n: number) =>
    `| ${String(n).padStart(3)} | ${String(n).padStart(3)} |   | const value${n} = compute(${n});`;
  const fileLines = Array.from({ length: 40 }, (_, i) => row(i + 1));
  const content = ["## Files (1)", "- a.ts → lines 4-43", "", ...fileLines, ""].join("\n");
  const total = countLines({ content });
  const newState = () =>
    createDiffCoverageState({ diffPath, totalLines: total, toc: "- a.ts → lines 4-43\n", content });
  const read = (state: ReturnType<typeof newState>, command: string, output: string) =>
    recordDiffReadFromToolResult({
      state,
      toolName: "shell",
      input: { command },
      output,
      cwd: "/work",
    });
  const covered = (state: ReturnType<typeof newState>) =>
    getDiffCoverageBreakdown({ state }).coveredRanges;
  // diff line n of the file body is file line n + 3
  const slice = (from: number, to: number) => fileLines.slice(from - 1, to).join("\n");

  it("credits the lines a plain sed range printed", () => {
    const state = newState();
    expect(read(state, `sed -n '4,10p' ${diffPath}`, slice(1, 7))).toBe(true);
    expect(covered(state)).toEqual([{ startLine: 4, endLine: 10 }]);
  });

  it("credits output whose line-number gutter was kept", () => {
    const state = newState();
    const gutter = slice(1, 5)
      .split("\n")
      .map((line, i) => `${String(i + 1).padStart(6)}\t${line}`)
      .join("\n");
    expect(read(state, `cat -n ${diffPath} | head -5`, gutter)).toBe(true);
    expect(covered(state)).toEqual([{ startLine: 4, endLine: 8 }]);
  });

  it("credits grep -n style gutters", () => {
    const state = newState();
    const gutter = slice(1, 4)
      .split("\n")
      .map((line, i) => `${i + 4}:${line}`)
      .join("\n");
    expect(read(state, `grep -n '' ${diffPath}`, gutter)).toBe(true);
    expect(covered(state)).toEqual([{ startLine: 4, endLine: 7 }]);
  });

  it("credits output with squeezed or trimmed whitespace", () => {
    const state = newState();
    const squeezed = slice(10, 15).replace(/ +/g, " ");
    expect(read(state, `cat ${diffPath} | tr -s ' '`, squeezed)).toBe(true);
    expect(covered(state)).toEqual([{ startLine: 13, endLine: 18 }]);

    const trimmed = slice(20, 24)
      .split("\n")
      .map((line) => line.trim())
      .join("\n");
    expect(read(state, `sed -E 's/^ +//' ${diffPath}`, trimmed)).toBe(true);
    expect(covered(state)).toEqual([
      { startLine: 13, endLine: 18 },
      { startLine: 23, endLine: 27 },
    ]);
  });

  it("counts a diff named through a glob that matches it, not one that does not", () => {
    const state = newState();
    expect(read(state, `cat /tmp/pr-?.diff`, slice(1, 4))).toBe(true);
    expect(read(state, `cat /tmp/pr-*.diff | tr -s ' '`, slice(11, 14))).toBe(true);
    expect(read(state, `cat /tmp/{pr-1,other}.diff`, slice(21, 24))).toBe(true);
    expect(read(state, `cat /tmp/other-*.diff`, slice(31, 34))).toBe(false);
    expect(read(state, `cat /var/*/pr-1.diff`, slice(35, 38))).toBe(false);
    expect(covered(state)).toEqual([
      { startLine: 4, endLine: 7 },
      { startLine: 14, endLine: 17 },
      { startLine: 24, endLine: 27 },
    ]);
  });

  it("counts a read of a cp copy of the diff, and credits repeated blocks wherever they sit", () => {
    const repeated = Array.from(
      { length: 4 },
      () => "| 100 | 100 |   | return render(template, context);",
    );
    const lines = [
      "## Files (1)",
      "- a.ts → lines 4-15",
      "",
      ...repeated,
      "| 1 | 1 | + | middle line one here",
      ...repeated,
      "",
    ];
    const text = lines.join("\n");
    const state = createDiffCoverageState({
      diffPath,
      totalLines: countLines({ content: text }),
      toc: "- a.ts → lines 4-15\n",
      content: text,
    });
    expect(read(state, `cp ${diffPath} /work/copy.diff`, "")).toBe(false);
    expect(state.aliasPaths).toEqual(["/work/copy.diff"]);
    expect(read(state, "cat copy.diff", repeated.slice(0, 3).join("\n"))).toBe(true);
    // the same text sits at lines 4-7 and 9-12; both copies were shown
    expect(covered(state)).toEqual([
      { startLine: 4, endLine: 7 },
      { startLine: 9, endLine: 12 },
    ]);
  });

  it("copies into a directory keep the file name", () => {
    const state = newState();
    read(state, `cp ${diffPath} /work/scratch/`, "");
    expect(state.aliasPaths).toEqual(["/work/scratch/pr-1.diff"]);
  });

  it("ignores output that is not the diff, calls that do not name it, and generic runs", () => {
    const state = newState();
    expect(read(state, `cat ${diffPath}`, "nothing relevant\nat all\nhere")).toBe(false);
    expect(read(state, "git diff", slice(1, 8))).toBe(false);
    expect(read(state, `echo ${diffPath}`, "}\n}\n}")).toBe(false);
    expect(
      recordDiffReadFromToolResult({
        state,
        toolName: "Read",
        input: { command: `cat ${diffPath}` },
        output: slice(1, 8),
        cwd: "/work",
      }),
    ).toBe(false);
    expect(
      recordDiffReadFromToolResult({
        state: createDiffCoverageState({ diffPath, totalLines: total, toc }),
        toolName: "shell",
        input: { command: `cat ${diffPath}` },
        output: slice(1, 8),
        cwd: "/work",
      }),
    ).toBe(false);
    expect(covered(state)).toEqual([]);
  });

  it("does not credit a line out of order or a run broken by other text", () => {
    const state = newState();
    const shuffled = [fileLines[4], fileLines[2], fileLines[9]].join("\n");
    expect(read(state, `cat ${diffPath}`, shuffled)).toBe(false);
    expect(covered(state)).toEqual([]);
  });

  it("accepts namespaced and Bash tool names and nested inputs", () => {
    const state = newState();
    const run = (toolName: string, input: unknown) =>
      recordDiffReadFromToolResult({ state, toolName, input, output: slice(1, 4), cwd: "/work" });
    expect(run("Bash", { command: `cat ${diffPath}` })).toBe(true);
    expect(run("arkwarden__shell", { args: { cmd: `cat ${diffPath}` } })).toBe(true);
    expect(run("bash", { command: 5 })).toBe(false);
  });
});

describe("coverage comes from what a read returned, not what it asked for", () => {
  const content = [
    "alpha line one",
    "bravo line two",
    "",
    "charlie line three",
    "delta line four",
  ].join("\n");
  const state = () =>
    createDiffCoverageState({ diffPath: "/tmp/pr.diff", totalLines: 5, toc: "", content });
  const call = { toolName: "Read", input: { file_path: "/tmp/pr.diff" }, cwd: "/tmp" };
  const numbered = (...lines: number[]) =>
    lines.map((n) => `${n}\t${content.split("\n")[n - 1]}`).join("\n");
  const covered = (s: DiffCoverageState) => getDiffCoverageBreakdown({ state: s }).coveredRanges;

  it("credits nothing for the call alone, or for one that failed", () => {
    const s = state();
    expect(recordDiffReadFromToolUse({ state: s, ...call })).toBe(false);
    expect(
      recordDiffReadFromToolResult({ state: s, ...call, output: "File content exceeds limit" }),
    ).toBe(false);
    expect(covered(s)).toEqual([]);
  });

  it("credits only the lines a cut-short read returned", () => {
    const s = state();
    recordDiffReadFromToolResult({ state: s, ...call, output: numbered(1, 2) });
    // line 3 is blank: there is nothing in it left to read
    expect(covered(s)).toEqual([{ startLine: 1, endLine: 3 }]);
  });

  it("credits a whole read, with a one-based offset and a short range", () => {
    const s = state();
    recordDiffReadFromToolResult({ state: s, ...call, output: numbered(1, 2, 3, 4, 5) });
    expect(covered(s)).toEqual([{ startLine: 1, endLine: 5 }]);
    const one = state();
    recordDiffReadFromToolResult({
      state: one,
      ...call,
      input: { file_path: "/tmp/pr.diff", offset: 4, limit: 1 },
      output: "00004| charlie line three",
    });
    expect(covered(one)).toEqual([{ startLine: 4, endLine: 4 }]);
  });
});

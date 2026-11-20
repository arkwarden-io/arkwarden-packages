/**
 * Progress comments: 266 LOC of published surface that had no test anywhere.
 *
 * The module exists for ONE reason — a progress comment is either an issue
 * comment or an inline review comment, the two live in non-overlapping id
 * spaces behind different REST endpoints, and asking the wrong endpoint for an
 * id it does not own is a 404. Everything here is therefore about ROUTING: given
 * a `type`, does the call land on the right method with the right arguments.
 *
 * That is invisible to types (both branches typecheck) and invisible in review
 * (the two blocks look alike), which is exactly the class of defect a test is
 * for. The octokit shape is structural precisely so it can be stubbed, so the
 * fakes below are the intended seam rather than a workaround.
 */
import { setLogger, silentLogger } from "@infraweaver-io/core/logger";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLeapingProgressComment,
  deleteProgressCommentApi,
  getProgressComment,
  parseProgressComment,
  updateProgressComment,
} from "./progressComment.ts";

/**
 * An octokit whose every method records its call and returns a distinguishable
 * payload. Each `data.id` differs per endpoint so a test can tell WHICH endpoint
 * answered, not merely that something did.
 */
function fakeOctokit() {
  const reply = (id: number, extra: Record<string, unknown> = {}) =>
    vi.fn(async () => ({
      data: { id, body: `body-${id}`, html_url: `https://gh/${id}`, ...extra },
    }));

  const rest = {
    issues: {
      createComment: reply(11),
      getComment: reply(12),
      updateComment: reply(13, { node_id: "node-issue" }),
      deleteComment: vi.fn(async () => ({})),
    },
    pulls: {
      createReplyForReviewComment: reply(21),
      getReviewComment: reply(22),
      updateReviewComment: reply(23, { node_id: "node-review" }),
      deleteReviewComment: vi.fn(async () => ({})),
    },
  };
  return { ctx: { octokit: { rest }, owner: "acme", repo: "platform-core" }, rest };
}

afterEach(() => setLogger(undefined));

describe("parseProgressComment", () => {
  it("parses the wire shape into a numeric id", () => {
    expect(parseProgressComment({ id: "4210", type: "review" })).toEqual({
      id: 4210,
      type: "review",
    });
  });

  it("rejects ids that are not positive integers", () => {
    // The caller short-circuits on undefined. A 0 or negative id would otherwise
    // be sent to GitHub as a comment_id and 404 mid-run.
    expect(parseProgressComment({ id: "0", type: "issue" })).toBeUndefined();
    expect(parseProgressComment({ id: "-3", type: "issue" })).toBeUndefined();
    expect(parseProgressComment({ id: "not-a-number", type: "issue" })).toBeUndefined();
  });

  it("rejects an id with trailing text and a type that is neither issue nor review", () => {
    expect(parseProgressComment({ id: "12abc", type: "issue" })).toBeUndefined();
    expect(parseProgressComment({ id: "1.5", type: "issue" })).toBeUndefined();
    expect(parseProgressComment({ id: "7", type: "pull" as "issue" })).toBeUndefined();
  });

  it("rejects absent, empty and null payloads", () => {
    expect(parseProgressComment(null)).toBeUndefined();
    expect(parseProgressComment(undefined)).toBeUndefined();
    expect(parseProgressComment({ id: "", type: "issue" })).toBeUndefined();
  });

  it("preserves the type verbatim — it decides every later endpoint", () => {
    expect(parseProgressComment({ id: "7", type: "issue" })?.type).toBe("issue");
    expect(parseProgressComment({ id: "7", type: "review" })?.type).toBe("review");
  });
});

describe("getProgressComment routes by type", () => {
  it("an issue comment is read through issues.getComment", async () => {
    const { ctx, rest } = fakeOctokit();
    const result = await getProgressComment(ctx, { id: 500, type: "issue" });

    expect(rest.issues.getComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 500,
    });
    expect(rest.pulls.getReviewComment).not.toHaveBeenCalled();
    expect(result.id).toBe(12);
  });

  it("a review comment is read through pulls.getReviewComment", async () => {
    const { ctx, rest } = fakeOctokit();
    const result = await getProgressComment(ctx, { id: 500, type: "review" });

    expect(rest.pulls.getReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 500,
    });
    expect(rest.issues.getComment).not.toHaveBeenCalled();
    // Same id 500, different endpoint, different answer — which is the whole
    // point: the id alone does not identify the comment, the pair does.
    expect(result.id).toBe(22);
  });

  it("normalises a null body to undefined", async () => {
    // GitHub returns `body: null` for a comment whose body was cleared; callers
    // treat the field as `string | undefined` and would otherwise branch wrong.
    const ctx = {
      owner: "acme",
      repo: "platform-core",
      octokit: {
        rest: {
          issues: {
            getComment: async () => ({ data: { id: 1, body: null, html_url: "u" } }),
          },
        },
      },
    } as unknown as Parameters<typeof getProgressComment>[0];
    expect((await getProgressComment(ctx, { id: 1, type: "issue" })).body).toBeUndefined();
  });
});

describe("updateProgressComment routes by type", () => {
  it("an issue comment is edited through issues.updateComment", async () => {
    const { ctx, rest } = fakeOctokit();
    const result = await updateProgressComment(ctx, { id: 900, type: "issue" }, "new body");

    expect(rest.issues.updateComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 900,
      body: "new body",
    });
    expect(rest.pulls.updateReviewComment).not.toHaveBeenCalled();
    expect(result.node_id).toBe("node-issue");
  });

  it("a review comment is edited through pulls.updateReviewComment", async () => {
    const { ctx, rest } = fakeOctokit();
    const result = await updateProgressComment(ctx, { id: 900, type: "review" }, "new body");

    expect(rest.pulls.updateReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 900,
      body: "new body",
    });
    expect(rest.issues.updateComment).not.toHaveBeenCalled();
    expect(result.node_id).toBe("node-review");
  });
});

describe("deleteProgressCommentApi routes by type", () => {
  it("an issue comment is deleted through issues.deleteComment", async () => {
    const { ctx, rest } = fakeOctokit();
    await deleteProgressCommentApi(ctx, { id: 33, type: "issue" });

    expect(rest.issues.deleteComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 33,
    });
    expect(rest.pulls.deleteReviewComment).not.toHaveBeenCalled();
  });

  it("a review comment is deleted through pulls.deleteReviewComment", async () => {
    const { ctx, rest } = fakeOctokit();
    await deleteProgressCommentApi(ctx, { id: 33, type: "review" });

    expect(rest.pulls.deleteReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      comment_id: 33,
    });
    expect(rest.issues.deleteComment).not.toHaveBeenCalled();
  });
});

describe("createLeapingProgressComment", () => {
  it("creates a top-level comment for an issue target", async () => {
    const { ctx, rest } = fakeOctokit();
    const created = await createLeapingProgressComment(
      ctx,
      { kind: "issue", issueNumber: 42 },
      "Leaping into action…",
    );

    expect(rest.issues.createComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      issue_number: 42,
      body: "Leaping into action…",
    });
    expect(created.comment).toEqual({ id: 11, type: "issue" });
  });

  it("creates a threaded reply for a reviewReply target", async () => {
    const { ctx, rest } = fakeOctokit();
    const created = await createLeapingProgressComment(
      ctx,
      { kind: "reviewReply", pullNumber: 7, replyToCommentId: 555 },
      "Leaping into action…",
    );

    expect(rest.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      pull_number: 7,
      comment_id: 555,
      body: "Leaping into action…",
    });
    expect(rest.issues.createComment).not.toHaveBeenCalled();
    // The returned type must be "review", or every later get/update/delete goes
    // to the issues endpoint with a review-comment id and 404s.
    expect(created.comment).toEqual({ id: 21, type: "review" });
  });

  it("falls back to a top-level comment when the review reply fails", async () => {
    // The reliability behaviour the file documents: the parent comment may have
    // been deleted, or the thread otherwise made unreachable, between the
    // webhook firing and the run starting. Losing the reply must not leave the
    // run with no progress surface at all.
    const { ctx, rest } = fakeOctokit();
    rest.pulls.createReplyForReviewComment.mockRejectedValueOnce(
      new Error("Not Found: parent comment deleted"),
    );
    const warn = vi.fn();
    setLogger({ ...silentLogger, warning: warn });

    const created = await createLeapingProgressComment(
      ctx,
      { kind: "reviewReply", pullNumber: 7, replyToCommentId: 555 },
      "Leaping into action…",
    );

    // PR # and issue # share GitHub's number space, so the pull number doubles
    // as the fallback target.
    expect(rest.issues.createComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "platform-core",
      issue_number: 7,
      body: "Leaping into action…",
    });
    // And crucially the TYPE flips with it. Returning "review" here would hand
    // the caller an issue-comment id tagged as a review comment, and every
    // subsequent update would 404 — a silent dead progress comment.
    expect(created.comment).toEqual({ id: 11, type: "issue" });

    // through the injected logger, with the reason, not to the process's console
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("parent comment deleted"));
  });

  it("does not swallow a failure of the fallback itself", async () => {
    // The fallback is a safety net, not a blanket. If the issue endpoint also
    // fails the caller must hear about it rather than continue believing a
    // progress comment exists.
    const { ctx, rest } = fakeOctokit();
    rest.pulls.createReplyForReviewComment.mockRejectedValueOnce(new Error("thread gone"));
    rest.issues.createComment.mockRejectedValueOnce(new Error("repo archived"));
    setLogger({ ...silentLogger, warning: vi.fn() });

    await expect(
      createLeapingProgressComment(
        ctx,
        { kind: "reviewReply", pullNumber: 7, replyToCommentId: 555 },
        "Leaping into action…",
      ),
    ).rejects.toThrow("repo archived");
  });

  it("does not attempt a fallback for an issue target", async () => {
    // There is nothing to fall back TO — a failed issue comment is just a
    // failure, and retrying it as a second issue comment would double-post.
    const { ctx, rest } = fakeOctokit();
    rest.issues.createComment.mockRejectedValueOnce(new Error("rate limited"));

    await expect(
      createLeapingProgressComment(ctx, { kind: "issue", issueNumber: 42 }, "body"),
    ).rejects.toThrow("rate limited");
    expect(rest.issues.createComment).toHaveBeenCalledTimes(1);
  });
});

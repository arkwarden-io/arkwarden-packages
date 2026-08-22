import { describe, expect, it } from "vitest";
import { errorMessage, errorMessageOr } from "./errors.ts";

describe("errorMessage", () => {
  it("returns an Error's message", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
  });

  it("falls back to the error name when the message is empty", () => {
    // `new Error()` and `throw new TypeError()` both reach logs as "" today.
    expect(errorMessage(new Error())).toBe("Error");
    expect(errorMessage(new TypeError(""))).toBe("TypeError");
  });

  it("appends a cause that adds information", () => {
    const err = new Error("request failed", { cause: new Error("ECONNREFUSED 10.0.0.1:443") });
    expect(errorMessage(err)).toBe("request failed (cause: ECONNREFUSED 10.0.0.1:443)");
  });

  it("does not append a cause the message already quotes", () => {
    const err = new Error("fetch failed: ECONNRESET", { cause: new Error("ECONNRESET") });
    expect(errorMessage(err)).toBe("fetch failed: ECONNRESET");
  });

  it("names the real causes behind an AggregateError", () => {
    // What `Promise.any` and undici's happy-eyeballs connect throw. `.message`
    // alone is "All promises were rejected", which identifies nothing.
    const err = new AggregateError(
      [new Error("ENETUNREACH 2606:50c0::1"), new Error("ECONNREFUSED 185.199.108.153")],
      "All promises were rejected",
    );
    expect(errorMessage(err)).toBe(
      "All promises were rejected: ENETUNREACH 2606:50c0::1; ECONNREFUSED 185.199.108.153",
    );
  });

  it("reads the message off a rejected non-Error object", () => {
    // A PostgREST error body, or a JSON-RPC error payload. `String(value)` on
    // this is "[object Object]".
    expect(errorMessage({ message: "duplicate key value", code: "23505" })).toBe(
      "duplicate key value",
    );
  });

  it("serialises a message-less payload instead of '[object Object]'", () => {
    expect(errorMessage({ code: "23505", details: "Key (id)=(7) already exists." })).toBe(
      '{"code":"23505","details":"Key (id)=(7) already exists."}',
    );
  });

  it("caps a large serialised payload", () => {
    const out = errorMessage({ blob: "x".repeat(5000) });
    expect(out.length).toBeLessThanOrEqual(513);
    expect(out.endsWith("…")).toBe(true);
  });

  it("stringifies primitives", () => {
    expect(errorMessage("plain string throw")).toBe("plain string throw");
    expect(errorMessage(404)).toBe("404");
    expect(errorMessage(null)).toBe("null");
    expect(errorMessage(undefined)).toBe("undefined");
  });

  it("never returns an empty string", () => {
    for (const value of [{}, [], "", "   ", Symbol("s")]) {
      expect(errorMessage(value).length).toBeGreaterThan(0);
    }
  });

  it("terminates on a self-referential cause chain", () => {
    const err = new Error("outer") as Error & { cause?: unknown };
    err.cause = err;
    expect(errorMessage(err)).toContain("outer");
  });

  it("survives a hostile toString", () => {
    const hostile = {
      toString() {
        throw new Error("nope");
      },
    };
    expect(errorMessage(hostile)).toBe("unknown error");
  });
});

describe("errorMessageOr", () => {
  it("passes through a real message", () => {
    expect(errorMessageOr(new Error("boom"), "could not finish")).toBe("boom");
  });

  it("uses the caller's copy when nothing is extractable", () => {
    expect(errorMessageOr({}, "could not finish")).toBe("could not finish");
  });
});

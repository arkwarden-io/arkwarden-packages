/**
 * Build the thrown value a `contracts/error-message.json` case describes.
 *
 * Lives in `src/` rather than in the test so BOTH repos' suites can construct
 * identical inputs from the shared fixture. `infraweaver-ui/tests/errors.test.ts`
 * imports it as `@infraweaver-io/core/errorCases` to check the INSTALLED build
 * against its own copy of the fixture; a case that built a subtly different value
 * on each side would let the consumer's expectation and this module's behaviour
 * disagree while both suites stayed green.
 */
export type ErrorCaseInput =
  | { kind: "error"; message: string }
  | { kind: "typeError"; message: string }
  | { kind: "errorWithCause"; message: string; cause: string }
  | { kind: "aggregate"; message: string; errors: string[] }
  | { kind: "value"; value: unknown }
  | { kind: "undefined" }
  | { kind: "hostileToString" }
  | { kind: "cyclicCause"; message: string };

export function buildErrorCase(input: ErrorCaseInput): unknown {
  switch (input.kind) {
    case "error":
      return new Error(input.message);
    case "typeError":
      return new TypeError(input.message);
    case "errorWithCause":
      return new Error(input.message, { cause: new Error(input.cause) });
    case "aggregate":
      return new AggregateError(
        input.errors.map((m) => new Error(m)),
        input.message,
      );
    case "value":
      return input.value;
    case "undefined":
      return undefined;
    case "hostileToString":
      return {
        toString() {
          throw new Error("nope");
        },
      };
    case "cyclicCause": {
      const err = new Error(input.message) as Error & { cause?: unknown };
      err.cause = err;
      return err;
    }
  }
}

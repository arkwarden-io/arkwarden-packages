/**
 * The compliance control ids that may appear in a finding's `compliance[]`.
 *
 * THIS IS THE JOIN KEY, and it is the one part of the wire that had nothing
 * guarding it. The engine derives these from its crosswalk theme tables; the
 * Cloud resolves each against its control pack to build per-control verdicts and
 * to enforce an org's required-control gate. The framework REGISTRY was already
 * pinned across the two repos — ids, names, authority, revision — but that sits
 * one level above the value actually being joined on, so an id the Cloud could
 * not resolve passed every test on both sides.
 *
 * The consequence is quiet and bad: the finding lands, evidences no control, and
 * a control with no failing evidence renders as a control that PASSED. Silence
 * that reads as coverage, on the claim the product is bought for.
 *
 * WHY THE LIST LIVES HERE rather than in either repo. The engine owns the
 * mapping FROM a defect TO a theme; the Cloud owns the control text and the
 * framework structure. Neither owns the agreed intersection, which is exactly
 * what a contract is. Each side asserts against this: the engine that its
 * emittable set equals it, the Cloud that every entry resolves in its pack.
 *
 * ADDING AN ID IS CLOUD-FIRST. Ship the Cloud's pack rows, then this package,
 * then the engine that can emit them — the reverse order emits an id nothing can
 * resolve, which is the failure above.
 *
 * Sorted and unique; the tests assert both, because the two sides compare
 * against this list rather than against each other.
 */
export const CONTROL_IDS: readonly string[] = Object.freeze([
  "A.5.15",
  "A.5.23",
  "A.8.16",
  "A.8.20",
  "A.8.24",
  "A1.1",
  "A1.2",
  "A2.1",
  "A2.2",
  "A2.3",
  "A3.a",
  "A4.1",
  "AC-17(2)",
  "AC-3",
  "AC-4",
  "AC-6",
  "AC-6(1)",
  "AC-6(10)",
  "AU-11",
  "AU-12",
  "AU-2",
  "B2.a",
  "B2.c",
  "B2.d",
  "B3.b",
  "B3.c",
  "B4.b",
  "B4.c",
  "B4.d",
  "B5.a",
  "B5.b",
  "C1.a",
  "C1.b",
  "CIR-11.2",
  "CIR-11.3",
  "CIR-11.5",
  "CIR-11.6",
  "CIR-11.7",
  "CIR-12.4",
  "CIR-3.2",
  "CIR-4.2",
  "CIR-6.3",
  "CIR-6.4",
  "CIR-6.6",
  "CIR-6.7",
  "CIR-6.8",
  "CIR-9.2",
  "CM-12",
  "CM-2",
  "CM-3",
  "CM-4",
  "CM-5",
  "CM-6",
  "CM-7",
  "CM-8",
  "CP-10",
  "CP-6",
  "CP-9",
  "DE.CM-09",
  "GDPR-25(2)",
  "GDPR-32(1)(a)",
  "GDPR-32(1)(b)",
  "GDPR-32(1)(c)",
  "IA-2",
  "IA-2(1)",
  "IA-2(2)",
  "IA-5",
  "IA-5(1)",
  "IA-5(7)",
  "ID.AM-02",
  "P1",
  "P13",
  "P2",
  "P5",
  "P9",
  "PR.AA-01",
  "PR.AA-03",
  "PR.AA-05",
  "PR.DS-01",
  "PR.DS-02",
  "PR.DS-11",
  "PR.IR-01",
  "PR.PS-01",
  "PR.PS-02",
  "PR.PS-04",
  "RTS-10(4)",
  "RTS-11(2)(a)",
  "RTS-11(2)(b)",
  "RTS-12(2)(a)",
  "RTS-12(2)(c)",
  "RTS-13(a)",
  "RTS-13(d)",
  "RTS-13(e)",
  "RTS-13(g)",
  "RTS-13(h)",
  "RTS-14(1)",
  "RTS-20(2)(a)",
  "RTS-21(a)",
  "RTS-21(d)",
  "RTS-21(f)",
  "RTS-6(2)",
  "RTS-7(1)",
  "RTS-8(2)(b)",
  "SA-22",
  "SC-12",
  "SC-13",
  "SC-28",
  "SC-28(1)",
  "SC-39",
  "SC-7",
  "SC-7(3)",
  "SC-7(5)",
  "SC-8",
  "SC-8(1)",
  "SI-2",
  "SI-4",
]);

/** Set form, for the resolve check each side runs. */
export const CONTROL_ID_SET: ReadonlySet<string> = new Set(CONTROL_IDS);

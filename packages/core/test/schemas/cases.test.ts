import { describe, expect, it } from "vitest";
import {
  AppealInfo,
  AppealSubmitReq,
  AppealSubmitRes,
  BusinessCasesArgs,
  BusinessCasesRes,
  BusinessDecisionsRes,
  MyReportsArgs,
  MyReportsRes,
} from "../../src/schemas/cases.ts";
import { NOW_PG, NOW_Z, U1, U2, U3 } from "./fixtures.ts";

const APPEAL_INFO = {
  appealable: true,
  can_appeal: true,
  decision_at: NOW_PG,
  window_ends_at: NOW_PG,
  appeal: null,
};

describe("MyReportsRes (get_my_reports, STU-60)", () => {
  const item = {
    report_id: U1,
    case_id: U2,
    reported_at: NOW_PG,
    reason: "store_refused",
    comment: null,
    has_photo: false,
    offer_id: U3,
    offer_title: "20% off hot drinks",
    business_id: U2,
    business_name: "Bath Beans",
    branch_id: null,
    branch_name: null,
    status: "needs_info",
    outcome: null,
    resolved_at: null,
    last_reply_at: NOW_PG,
    can_reply: true,
  };

  it("parses a page as the RPC returns it", () => {
    const parsed = MyReportsRes.parse({ items: [item], next_cursor: "eyJ0IjoiMjAyNyJ9" });
    expect(parsed.items[0]?.status).toBe("needs_info");
  });

  it("refuses business-side statuses the student never sees", () => {
    expect(
      MyReportsRes.safeParse({ items: [{ ...item, status: "waiting_student" }], next_cursor: null }).success,
    ).toBe(false);
  });

  it("checks the paging arguments", () => {
    expect(MyReportsArgs.safeParse({ p_limit: 30 }).success).toBe(true);
    expect(MyReportsArgs.safeParse({ p_limit: 31 }).success).toBe(false);
  });
});

describe("BusinessCasesRes (get_business_cases, G1)", () => {
  it("parses an upheld case with its appeal block and first-name-only reporters", () => {
    const parsed = BusinessCasesRes.parse({
      items: [
        {
          case_id: U1,
          branch_id: U2,
          branch_name: "Milsom Street",
          offer_id: null,
          offer_title: null,
          reason: "not_as_described",
          priority: "normal",
          status: "resolved",
          report_count: 2,
          reporters: [
            {
              first_name: "Sam",
              reported_at: NOW_PG,
              reason: "not_as_described",
              comment: "Smaller than shown",
            },
            { first_name: null, reported_at: NOW_PG, reason: "not_as_described", comment: null },
          ],
          business_deadline_at: NOW_PG,
          business_replied_at: null,
          business_marked_fixed_at: null,
          outcome: "business_fixed",
          upheld: true,
          resolved_at: NOW_PG,
          created_at: NOW_PG,
          can_reply: false,
          appeal: { ...APPEAL_INFO, appeal: { appeal_id: U3, status: "submitted", reply_due_at: NOW_Z } },
        },
      ],
      next_cursor: null,
    });
    expect(parsed.items[0]?.reporters).toHaveLength(2);
  });

  it("limits p_status to open or closed", () => {
    expect(BusinessCasesArgs.safeParse({ p_business_id: U1, p_status: "open" }).success).toBe(true);
    expect(BusinessCasesArgs.safeParse({ p_business_id: U1, p_status: "resolved" }).success).toBe(false);
  });
});

describe("BusinessDecisionsRes (get_business_decisions, BP-104)", () => {
  it("parses case, strike and automatic-pause decisions", () => {
    const parsed = BusinessDecisionsRes.parse({
      items: [
        {
          subject_type: "strike",
          subject_id: U1,
          case_id: U2,
          offer_id: U3,
          offer_title: "Coffee",
          branch_id: null,
          reason: "Upheld report: store_refused",
          outcome: null,
          expires_at: NOW_PG,
          appeal: APPEAL_INFO,
        },
        {
          subject_type: "auto_pause",
          subject_id: U3,
          case_id: null,
          offer_id: U3,
          offer_title: "Coffee",
          branch_id: null,
          reason: "auto_paused",
          outcome: null,
          appeal: null,
        },
      ],
    });
    expect(parsed.items.map((i) => i.subject_type)).toEqual(["strike", "auto_pause"]);
  });

  it("refuses an appeal block without its window", () => {
    expect(AppealInfo.safeParse({ appealable: true, can_appeal: true, appeal: null }).success).toBe(false);
  });
});

describe("AppealSubmitReq / AppealSubmitRes (Appendix A §A9)", () => {
  it("trims the body and checks the subject type", () => {
    const parsed = AppealSubmitReq.parse({
      appellant_type: "business",
      appellant_id: U1,
      subject_type: "case",
      subject_id: U2,
      body: "  We fixed it the same day.  ",
    });
    expect(parsed.body).toBe("We fixed it the same day.");
    expect(
      AppealSubmitReq.safeParse({
        appellant_type: "business",
        appellant_id: U1,
        subject_type: "x",
        subject_id: U2,
        body: "b",
      }).success,
    ).toBe(false);
    expect(AppealSubmitRes.parse({ appeal_id: U3, status: "submitted", reply_due_at: NOW_Z }).status).toBe(
      "submitted",
    );
  });
});

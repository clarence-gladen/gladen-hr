import { describe, it, expect } from "vitest";
import { daysUntil, urgencyFor, buildExpiryList, needsAttention } from "./expiries";

describe("daysUntil", () => {
  it("counts whole days ahead", () => {
    expect(daysUntil("2026-12-24", "2026-12-14")).toBe(10);
  });

  it("is zero on the day itself", () => {
    expect(daysUntil("2026-12-14", "2026-12-14")).toBe(0);
  });

  it("goes negative once past, across a year boundary", () => {
    expect(daysUntil("2026-12-31", "2027-01-02")).toBe(-2);
  });
});

describe("urgencyFor", () => {
  it("buckets by 30/60/90 days", () => {
    expect(urgencyFor(-1)).toBe("expired");
    expect(urgencyFor(0)).toBe("within30");
    expect(urgencyFor(30)).toBe("within30");
    expect(urgencyFor(31)).toBe("within60");
    expect(urgencyFor(60)).toBe("within60");
    expect(urgencyFor(90)).toBe("within90");
    expect(urgencyFor(91)).toBe("later");
  });
});

describe("buildExpiryList", () => {
  const today = "2026-12-14";

  it("merges passes, company items and contracts, soonest first", () => {
    const { items, missingPass } = buildExpiryList(
      {
        employees: [
          { id: "e1", full_name: "ZIN", residency_status: "work_permit", work_pass_number: "WP1", work_pass_expiry: "2027-01-10" },
          { id: "e2", full_name: "MOE", residency_status: "s_pass", work_pass_number: null, work_pass_expiry: null },
          { id: "e3", full_name: "TAN", residency_status: "citizen", work_pass_number: null, work_pass_expiry: null },
        ],
        companyItems: [{ id: "c1", name: "bizSAFE Level 3", reference: null, expiry_date: "2026-07-19" }],
        contracts: [
          { id: "k1", client_name: "Shipyard", site_name: "Tuas", end_date: "2028-03-31" },
          { id: "k2", client_name: "Open-ended", site_name: null, end_date: null },
        ],
      },
      today
    );

    expect(items.map((i) => i.key)).toEqual(["company-c1", "pass-e1", "contract-k1"]);
    expect(items[0].urgency).toBe("expired");
    expect(items[1]).toMatchObject({ subtitle: "Work permit · WP1", daysLeft: 27, urgency: "within30" });
    expect(items[2]).toMatchObject({ title: "Shipyard — Tuas", urgency: "later" });
    expect(missingPass.map((m) => m.full_name)).toEqual(["MOE"]);
  });

  it("flags only items within the alert window", () => {
    const { items } = buildExpiryList(
      {
        employees: [],
        companyItems: [
          { id: "a", name: "Soon", reference: null, expiry_date: "2027-03-14" },
          { id: "b", name: "Far", reference: null, expiry_date: "2027-03-15" },
        ],
        contracts: [],
      },
      today
    );
    expect(items.filter(needsAttention).map((i) => i.title)).toEqual(["Soon"]);
  });
});

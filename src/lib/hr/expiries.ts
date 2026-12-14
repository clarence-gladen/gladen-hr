import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Expiry tracker: foreign workers' passes, company licences/certificates and
 * client contract end dates, in one list sorted by how soon they run out.
 */

/** Anything expiring within this many days needs attention. */
export const ALERT_WINDOW_DAYS = 90;

export type ExpiryKind = "work_pass" | "company" | "contract";
export type ExpiryUrgency = "expired" | "within30" | "within60" | "within90" | "later";

export interface ExpiryItem {
  key: string;
  kind: ExpiryKind;
  title: string;
  subtitle: string | null;
  expiryDate: string;
  daysLeft: number;
  urgency: ExpiryUrgency;
  href: string | null;
}

export interface MissingPassEmployee {
  id: string;
  full_name: string;
  residency_status: string;
}

/** Whole days from today to dateStr (both YYYY-MM-DD). Negative = already past. */
export function daysUntil(dateStr: string, todayStr: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(dateStr) - toUtc(todayStr)) / 86_400_000);
}

export function urgencyFor(daysLeft: number): ExpiryUrgency {
  if (daysLeft < 0) return "expired";
  if (daysLeft <= 30) return "within30";
  if (daysLeft <= 60) return "within60";
  if (daysLeft <= ALERT_WINDOW_DAYS) return "within90";
  return "later";
}

export function needsAttention(item: Pick<ExpiryItem, "urgency">): boolean {
  return item.urgency !== "later";
}

const PASS_LABEL: Record<string, string> = {
  work_permit: "Work permit",
  s_pass: "S Pass",
};

export interface ExpirySources {
  employees: {
    id: string;
    full_name: string;
    residency_status: string;
    work_pass_number: string | null;
    work_pass_expiry: string | null;
  }[];
  companyItems: { id: string; name: string; reference: string | null; expiry_date: string }[];
  contracts: { id: string; client_name: string; site_name: string | null; end_date: string | null }[];
}

/** Builds the sorted list (soonest first) plus foreign workers with no expiry recorded. */
export function buildExpiryList(
  sources: ExpirySources,
  todayStr: string
): { items: ExpiryItem[]; missingPass: MissingPassEmployee[] } {
  const items: ExpiryItem[] = [];
  const missingPass: MissingPassEmployee[] = [];

  const make = (
    base: Omit<ExpiryItem, "daysLeft" | "urgency">
  ): ExpiryItem => {
    const daysLeft = daysUntil(base.expiryDate, todayStr);
    return { ...base, daysLeft, urgency: urgencyFor(daysLeft) };
  };

  for (const emp of sources.employees) {
    const passLabel = PASS_LABEL[emp.residency_status];
    if (!passLabel) continue; // citizens and PRs have no work pass
    if (!emp.work_pass_expiry) {
      missingPass.push({ id: emp.id, full_name: emp.full_name, residency_status: emp.residency_status });
      continue;
    }
    items.push(
      make({
        key: `pass-${emp.id}`,
        kind: "work_pass",
        title: emp.full_name,
        subtitle: emp.work_pass_number ? `${passLabel} · ${emp.work_pass_number}` : passLabel,
        expiryDate: emp.work_pass_expiry,
        href: `/manager/employees/${emp.id}`,
      })
    );
  }

  for (const c of sources.companyItems) {
    items.push(
      make({
        key: `company-${c.id}`,
        kind: "company",
        title: c.name,
        subtitle: c.reference,
        expiryDate: c.expiry_date,
        href: null,
      })
    );
  }

  for (const c of sources.contracts) {
    if (!c.end_date) continue;
    items.push(
      make({
        key: `contract-${c.id}`,
        kind: "contract",
        title: c.site_name ? `${c.client_name} — ${c.site_name}` : c.client_name,
        subtitle: "Client contract ends",
        expiryDate: c.end_date,
        href: `/manager/contracts/${c.id}`,
      })
    );
  }

  items.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.title.localeCompare(b.title));
  missingPass.sort((a, b) => a.full_name.localeCompare(b.full_name));
  return { items, missingPass };
}

/** Fetches every source the tracker reads. Active employees and contracts only. */
export async function loadExpirySources(supabase: SupabaseClient): Promise<ExpirySources> {
  const [empRes, companyRes, contractRes] = await Promise.all([
    supabase
      .from("employees")
      .select("id, full_name, residency_status, work_pass_number, work_pass_expiry")
      .eq("status", "active")
      .in("residency_status", ["work_permit", "s_pass"]),
    supabase.from("company_expiries").select("id, name, reference, expiry_date"),
    supabase
      .from("contracts")
      .select("id, client_name, site_name, end_date")
      .eq("status", "active")
      .not("end_date", "is", null),
  ]);
  return {
    employees: empRes.data ?? [],
    companyItems: companyRes.data ?? [],
    contracts: contractRes.data ?? [],
  };
}

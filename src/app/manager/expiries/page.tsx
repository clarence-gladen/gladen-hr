import { createClient } from "@/lib/supabase/server";
import { Header } from "@/components/header";
import { todaySG } from "@/lib/utils/date";
import { buildExpiryList, loadExpirySources } from "@/lib/hr/expiries";
import { ExpiriesClient, type CompanyExpiryRow } from "./expiries-client";

export default async function ExpiriesPage() {
  const supabase = await createClient();

  const [sources, companyRes] = await Promise.all([
    loadExpirySources(supabase),
    supabase
      .from("company_expiries")
      .select("id, name, reference, expiry_date, notes")
      .order("expiry_date"),
  ]);

  const { items, missingPass } = buildExpiryList(sources, todaySG());
  const companyRows: CompanyExpiryRow[] = companyRes.data ?? [];

  return (
    <>
      <Header title="Expiry tracker" />
      <ExpiriesClient items={items} missingPass={missingPass} companyRows={companyRows} />
    </>
  );
}

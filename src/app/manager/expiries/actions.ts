"use server";

import { createClient } from "@/lib/supabase/server";

export interface CompanyExpiryInput {
  name: string;
  reference: string;
  expiryDate: string;
  notes: string;
}

/**
 * Adds (id = null) or updates a company licence/certificate. Manager-only via RLS.
 * Called programmatically, so no revalidatePath — the client calls router.refresh().
 */
export async function saveCompanyExpiryAction(
  id: string | null,
  input: CompanyExpiryInput
): Promise<{ error?: string }> {
  const name = input.name.trim();
  if (!name) return { error: "Please enter a name." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) return { error: "Please enter the expiry date." };

  const row = {
    name,
    reference: input.reference.trim() || null,
    expiry_date: input.expiryDate,
    notes: input.notes.trim() || null,
  };

  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("company_expiries").update(row).eq("id", id)
    : await supabase.from("company_expiries").insert(row);
  if (error) return { error: error.message };
  return {};
}

export async function deleteCompanyExpiryAction(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("company_expiries").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

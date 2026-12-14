"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ensureLeaveBalances } from "@/lib/leave/balances";
import type { DocumentType, EmployeeStatus, ResidencyStatus, SkillLevel } from "@/lib/types/database";

interface EmployeeFormValues {
  fullName: string;
  nric: string;
  dateOfBirth: string;
  mobileNumber: string;
  residencyStatus: ResidencyStatus;
  sprEffectiveDate: string;
  workPassNumber: string;
  workPassExpiry: string;
  designation: string;
  employmentStartDate: string;
  baseSalary: string;
  skillLevel: SkillLevel;
  bankName: string;
  bankAccountNumber: string;
  workDaysPerWeek: 5 | 6;
  featureCheckin: boolean;
  featureChecklist: boolean;
}

function readForm(formData: FormData): EmployeeFormValues {
  return {
    fullName: String(formData.get("fullName") ?? "").trim(),
    nric: String(formData.get("nric") ?? "").trim(),
    dateOfBirth: String(formData.get("dateOfBirth") ?? ""),
    mobileNumber: String(formData.get("mobileNumber") ?? "").replace(/\D/g, ""),
    residencyStatus: String(formData.get("residencyStatus") ?? "citizen") as ResidencyStatus,
    sprEffectiveDate: String(formData.get("sprEffectiveDate") ?? ""),
    workPassNumber: String(formData.get("workPassNumber") ?? "").trim().toUpperCase(),
    workPassExpiry: String(formData.get("workPassExpiry") ?? ""),
    designation: String(formData.get("designation") ?? "").trim(),
    employmentStartDate: String(formData.get("employmentStartDate") ?? ""),
    baseSalary: String(formData.get("baseSalary") ?? "0"),
    skillLevel: String(formData.get("skillLevel") ?? "basic_skilled") as SkillLevel,
    bankName: String(formData.get("bankName") ?? "").trim(),
    bankAccountNumber: String(formData.get("bankAccountNumber") ?? "").trim(),
    workDaysPerWeek: Number(formData.get("workDaysPerWeek") ?? 5) === 6 ? 6 : 5,
    featureCheckin: formData.get("featureCheckin") === "on",
    featureChecklist: formData.get("featureChecklist") === "on",
  };
}

/** Work pass fields only apply to foreign workers; cleared for citizens and PRs. */
function workPassColumns(values: EmployeeFormValues) {
  const foreign = values.residencyStatus === "work_permit" || values.residencyStatus === "s_pass";
  return {
    work_pass_number: foreign && values.workPassNumber ? values.workPassNumber : null,
    work_pass_expiry: foreign && values.workPassExpiry ? values.workPassExpiry : null,
  };
}

export async function createEmployeeAction(
  _prevState: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const values = readForm(formData);

  if (!values.fullName || !values.nric || !values.dateOfBirth || !values.mobileNumber || !values.employmentStartDate) {
    return { error: "Please fill in all required fields." };
  }

  const { data: encrypted, error: encryptError } = await supabase.rpc("encrypt_nric", {
    plain: values.nric,
    secret: process.env.NRIC_ENCRYPTION_KEY!,
  });

  if (encryptError) {
    return { error: encryptError.message };
  }

  const { data: employee, error } = await supabase
    .from("employees")
    .insert({
      full_name: values.fullName,
      nric_encrypted: encrypted,
      nric_last4: values.nric.slice(-4).toUpperCase(),
      date_of_birth: values.dateOfBirth,
      mobile_number: `65${values.mobileNumber}`,
      residency_status: values.residencyStatus,
      spr_effective_date:
        values.residencyStatus === "pr" && values.sprEffectiveDate
          ? values.sprEffectiveDate
          : null,
      ...workPassColumns(values),
      designation: values.designation || null,
      employment_start_date: values.employmentStartDate,
      base_salary: Number(values.baseSalary) || 0,
      skill_level: values.skillLevel,
      bank_name: values.bankName || null,
      bank_account_number: values.bankAccountNumber || null,
      work_days_per_week: values.workDaysPerWeek,
      feature_checkin: values.featureCheckin,
      feature_checklist: values.featureChecklist,
    })
    .select("id")
    .single();

  if (error || !employee) {
    return { error: error?.message ?? "Failed to create employee." };
  }

  await ensureLeaveBalances(supabase, employee.id, values.employmentStartDate);

  revalidatePath("/manager/employees");
  redirect("/manager/employees");
}

export async function updateEmployeeAction(
  id: string,
  _prevState: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const values = readForm(formData);

  if (!values.fullName || !values.dateOfBirth || !values.mobileNumber || !values.employmentStartDate) {
    return { error: "Please fill in all required fields." };
  }

  const update: Record<string, unknown> = {
    full_name: values.fullName,
    date_of_birth: values.dateOfBirth,
    mobile_number: `65${values.mobileNumber}`,
    residency_status: values.residencyStatus,
    spr_effective_date:
      values.residencyStatus === "pr" && values.sprEffectiveDate
        ? values.sprEffectiveDate
        : null,
    ...workPassColumns(values),
    designation: values.designation || null,
    employment_start_date: values.employmentStartDate,
    base_salary: Number(values.baseSalary) || 0,
    skill_level: values.skillLevel,
    bank_name: values.bankName || null,
    bank_account_number: values.bankAccountNumber || null,
    work_days_per_week: values.workDaysPerWeek,
    feature_checkin: values.featureCheckin,
    feature_checklist: values.featureChecklist,
  };

  if (values.nric) {
    const { data: encrypted, error: encryptError } = await supabase.rpc("encrypt_nric", {
      plain: values.nric,
      secret: process.env.NRIC_ENCRYPTION_KEY!,
    });

    if (encryptError) {
      return { error: encryptError.message };
    }

    update.nric_encrypted = encrypted;
    update.nric_last4 = values.nric.slice(-4).toUpperCase();
  }

  const { error } = await supabase.from("employees").update(update).eq("id", id);

  if (error) {
    return { error: error.message };
  }

  await ensureLeaveBalances(supabase, id, values.employmentStartDate);

  revalidatePath("/manager/employees");
  revalidatePath(`/manager/employees/${id}`);
  redirect(`/manager/employees/${id}`);
}

export async function setEmployeeStatusAction(
  id: string,
  status: EmployeeStatus
): Promise<void> {
  const supabase = await createClient();
  const update: Record<string, unknown> = { status };
  if (status === "active") update.employment_end_date = null;
  await supabase.from("employees").update(update).eq("id", id);
  revalidatePath("/manager/employees");
  revalidatePath(`/manager/employees/${id}`);
}

export async function revealNricAction(
  employeeId: string,
): Promise<{ nric?: string; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_employee_nric", {
    p_employee_id: employeeId,
    p_secret: process.env.NRIC_ENCRYPTION_KEY!,
  });
  if (error) return { error: error.message };
  return { nric: data as string };
}

export async function offboardEmployeeAction(
  id: string,
  endDate: string
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("employees")
    .update({ status: "inactive", employment_end_date: endDate })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/manager/employees");
  revalidatePath(`/manager/employees/${id}`);
  return {};
}

export async function uploadEmployeeDocumentAction(
  employeeId: string,
  documentType: DocumentType,
  formData: FormData
): Promise<{ error?: string }> {
  const supabase = await createClient();

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) return { error: "No file selected." };

  const ext = file.name.split(".").pop() ?? "bin";
  const path = `${employeeId}/${documentType}-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage.from("documents").upload(path, file);
  if (uploadError) return { error: uploadError.message };

  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("documents").insert({
    employee_id: employeeId,
    document_type: documentType,
    file_url: path,
    uploaded_by: auth.user?.id,
  });

  if (error) {
    await supabase.storage.from("documents").remove([path]);
    return { error: error.message };
  }

  return {};
}

export async function deleteEmployeeDocumentAction(
  documentId: string,
  filePath: string
): Promise<{ error?: string }> {
  const supabase = await createClient();
  await supabase.storage.from("documents").remove([filePath]);
  const { error } = await supabase.from("documents").delete().eq("id", documentId);
  if (error) return { error: error.message };
  return {};
}

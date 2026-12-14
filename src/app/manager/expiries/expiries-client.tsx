"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fmtDate } from "@/lib/utils/date";
import {
  ALERT_WINDOW_DAYS,
  needsAttention,
  type ExpiryItem,
  type ExpiryUrgency,
  type MissingPassEmployee,
} from "@/lib/hr/expiries";
import { deleteCompanyExpiryAction, saveCompanyExpiryAction } from "./actions";

export interface CompanyExpiryRow {
  id: string;
  name: string;
  reference: string | null;
  expiry_date: string;
  notes: string | null;
}

const PILL: Record<ExpiryUrgency, string> = {
  expired: "g-pill-critical",
  within30: "g-pill-critical",
  within60: "g-pill-attention",
  within90: "g-pill-attention",
  later: "g-pill-neutral",
};

const KIND_ICON: Record<ExpiryItem["kind"], string> = {
  work_pass: "🪪",
  company: "📜",
  contract: "📑",
};

function daysLabel(days: number): string {
  if (days < 0) return `Expired ${-days}d ago`;
  if (days === 0) return "Expires today";
  return `${days}d left`;
}

function ItemRow({ item }: { item: ExpiryItem }) {
  const body = (
    <>
      <span className="flex min-w-0 items-start gap-2.5">
        <span className="text-[17px] leading-tight" aria-hidden="true">{KIND_ICON[item.kind]}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{item.title}</span>
          <span className="block truncate text-[12px] text-muted">
            {item.subtitle ? `${item.subtitle} · ` : ""}
            {fmtDate(item.expiryDate)}
          </span>
        </span>
      </span>
      <span className={`g-pill shrink-0 ${PILL[item.urgency]}`}>{daysLabel(item.daysLeft)}</span>
    </>
  );
  return (
    <li>
      {item.href ? (
        <Link href={item.href} className="g-row">{body}</Link>
      ) : (
        <div className="g-row">{body}</div>
      )}
    </li>
  );
}

const inputClass =
  "w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-[15px] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

function CompanyForm({
  row,
  onDone,
}: {
  row: CompanyExpiryRow | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState(row?.name ?? "");
  const [reference, setReference] = useState(row?.reference ?? "");
  const [expiryDate, setExpiryDate] = useState(row?.expiry_date ?? "");
  const [notes, setNotes] = useState(row?.notes ?? "");

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await saveCompanyExpiryAction(row?.id ?? null, { name, reference, expiryDate, notes });
      if (res.error) setError(res.error);
      else {
        onDone();
        router.refresh();
      }
    });
  }

  function remove() {
    if (!row) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCompanyExpiryAction(row.id);
      if (res.error) setError(res.error);
      else {
        onDone();
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-2.5 border-t border-line-soft bg-[#fbfcfd] px-3.5 py-3">
      <input className={inputClass} placeholder="Name, e.g. bizSAFE Level 3" value={name} onChange={(e) => setName(e.target.value)} />
      <input className={inputClass} placeholder="Reference / certificate no. (optional)" value={reference} onChange={(e) => setReference(e.target.value)} />
      <label className="block">
        <span className="mb-1 block text-[12px] text-muted">Expiry date</span>
        <input type="date" className={inputClass} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
      </label>
      <input className={inputClass} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      {error && <p className="text-[12px] text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={save}
          className="flex-1 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onDone}
          className="rounded-lg border border-line px-4 py-2.5 text-sm font-semibold text-muted"
        >
          Cancel
        </button>
      </div>
      {row &&
        (confirmDelete ? (
          <div className="flex items-center gap-2 text-[12.5px]">
            <span className="text-red-700">Delete “{row.name}”?</span>
            <button type="button" disabled={pending} onClick={remove} className="font-semibold text-red-700">
              Yes, delete
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="font-semibold text-muted">
              Keep
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="text-[12.5px] font-semibold text-red-700">
            Delete
          </button>
        ))}
    </div>
  );
}

export function ExpiriesClient({
  items,
  missingPass,
  companyRows,
}: {
  items: ExpiryItem[];
  missingPass: MissingPassEmployee[];
  companyRows: CompanyExpiryRow[];
}) {
  const [editing, setEditing] = useState<string | null>(null); // row id, "new", or null
  const attention = items.filter(needsAttention);
  const later = items.filter((i) => !needsAttention(i));

  return (
    <main className="flex-1 space-y-6 px-4 py-5">
      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="g-label">Needs attention · expired or within {ALERT_WINDOW_DAYS} days</h2>
          <span className="g-num text-[12.5px] font-medium text-muted">{attention.length}</span>
        </div>
        {attention.length === 0 ? (
          <p className="g-card px-4 py-3.5 text-[13px] text-muted">Nothing expires in the next {ALERT_WINDOW_DAYS} days.</p>
        ) : (
          <ul className="g-panel">
            {attention.map((item) => (
              <ItemRow key={item.key} item={item} />
            ))}
          </ul>
        )}
      </section>

      {missingPass.length > 0 && (
        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h2 className="g-label">Pass expiry not recorded</h2>
            <span className="g-num text-[12.5px] font-medium text-muted">{missingPass.length}</span>
          </div>
          <p className="mb-2 text-[12.5px] leading-snug text-muted">
            Tap a name to add their work permit / S Pass number and expiry date.
          </p>
          <ul className="g-panel">
            {missingPass.map((emp) => (
              <li key={emp.id}>
                <Link href={`/manager/employees/${emp.id}/edit`} className="g-row">
                  <span className="truncate text-sm font-medium">{emp.full_name}</span>
                  <span className="g-pill g-pill-attention shrink-0">
                    {emp.residency_status === "s_pass" ? "S Pass" : "Work permit"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {later.length > 0 && (
        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h2 className="g-label">Later</h2>
            <span className="g-num text-[12.5px] font-medium text-muted">{later.length}</span>
          </div>
          <ul className="g-panel">
            {later.map((item) => (
              <ItemRow key={item.key} item={item} />
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="g-label mb-2">Company licences & certificates</h2>
        <div className="g-panel">
          {companyRows.map((row) => (
            <div key={row.id}>
              <button
                type="button"
                onClick={() => setEditing(editing === row.id ? null : row.id)}
                className="g-row w-full text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{row.name}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {row.reference ? `${row.reference} · ` : ""}Expires {fmtDate(row.expiry_date)}
                  </span>
                  {row.notes && <span className="block text-[12px] text-muted">{row.notes}</span>}
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-brand">
                  {editing === row.id ? "Close" : "Edit"}
                </span>
              </button>
              {editing === row.id && <CompanyForm row={row} onDone={() => setEditing(null)} />}
            </div>
          ))}
          {editing === "new" ? (
            <CompanyForm row={null} onDone={() => setEditing(null)} />
          ) : (
            <button
              type="button"
              onClick={() => setEditing("new")}
              className="g-row w-full text-left text-sm font-semibold text-brand"
            >
              + Add licence or certificate
            </button>
          )}
        </div>
        <p className="mt-2 text-[12px] leading-snug text-muted">
          Work passes are edited on each employee’s page. Contract end dates come from Contracts.
        </p>
      </section>
    </main>
  );
}

"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { api } from "../../../lib/api";

type Mapping = {
  firstName: string;
  lastName: string;
  email: string;
  companyName: string;
  jobTitle: string;
  source: string;
};
type Job = {
  id: string;
  fileName: string;
  status: "previewed" | "committed";
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  importedRows: number;
  skippedRows: number;
  createdAt: string;
  committedAt: string | null;
};
type ImportRow = {
  id: string;
  rowNumber: number;
  data: {
    firstName: string;
    lastName: string;
    email: string | null;
    companyName: string | null;
    jobTitle: string | null;
    source: string;
  };
  status: "valid" | "invalid" | "duplicate" | "imported";
  errors: string[];
  duplicateCandidates: {
    type: "existing" | "row" | "concurrent";
    leadId?: string;
    rowNumber?: number;
    firstName?: string;
    lastName?: string;
    email?: string;
  }[];
  importedLeadId: string | null;
};
type PageResult = {
  data: Job;
  rows: ImportRow[];
  meta: { page: number; pageSize: number; total: number };
};
type PreviewResult = { data: Job; reused: boolean };
type CommitResult = {
  data: {
    importId: string;
    status: string;
    totalRows: number;
    importedRows: number;
    invalidRows: number;
    duplicateRows: number;
    skippedRows: number;
  };
  alreadyCommitted: boolean;
};

const mappingFields: { key: keyof Mapping; label: string; required: boolean; aliases: string[] }[] = [
  { key: "firstName", label: "First name", required: true, aliases: ["firstname", "givenname"] },
  { key: "lastName", label: "Last name", required: true, aliases: ["lastname", "surname", "familyname"] },
  { key: "email", label: "Email", required: false, aliases: ["emailaddress", "email"] },
  { key: "companyName", label: "Company", required: false, aliases: ["company", "companyname", "organization", "organisation"] },
  { key: "jobTitle", label: "Job title", required: false, aliases: ["jobtitle", "title", "position"] },
  { key: "source", label: "Source", required: false, aliases: ["leadsource", "source"] },
];

function parseHeader(csv: string): string[] {
  const values: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i += 1) {
    const character = csv[i];
    if (quoted) {
      if (character === '"' && csv[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      values.push(field.trim());
      field = "";
    } else if (character === "\n" || character === "\r") {
      break;
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error("The CSV header contains an unclosed quoted value.");
  values.push(field.trim().replace(/^\uFEFF/, ""));
  if (!values.length || values.every((value) => !value)) {
    throw new Error("The CSV must start with a header row.");
  }
  return values;
}

function suggestMapping(headers: string[]): Mapping {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const result: Mapping = {
    firstName: "", lastName: "", email: "",
    companyName: "", jobTitle: "", source: "",
  };
  for (const field of mappingFields) {
    const found = headers.findIndex((header) => field.aliases.includes(normalize(header)));
    if (found >= 0) result[field.key] = String(found);
  }
  return result;
}

export default function LeadImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Mapping>({
    firstName: "", lastName: "", email: "", companyName: "", jobTitle: "", source: "",
  });
  const [job, setJob] = useState<Job | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [saving, setSaving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadPage = useCallback(async (importId: string, nextPage: number) => {
    const result = await api<PageResult>(
      "/lead-imports/" + importId + "?page=" + nextPage + "&pageSize=50",
    );
    setJob(result.data);
    setRows(result.rows);
    setPage(result.meta.page);
    setTotalPages(Math.max(1, Math.ceil(result.meta.total / result.meta.pageSize)));
  }, []);

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
    setJob(null);
    setRows([]);
    setNotice("");
    setError("");
    if (!selected) {
      setCsvText("");
      setHeaders([]);
      return;
    }
    try {
      const content = await selected.text();
      setCsvText(content);
      const nextHeaders = parseHeader(content);
      setHeaders(nextHeaders);
      setMapping(suggestMapping(nextHeaders));
    } catch (value) {
      setCsvText("");
      setHeaders([]);
      setError(value instanceof Error ? value.message : "The selected CSV could not be read.");
    }
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !csvText || mapping.firstName === "" || mapping.lastName === "" || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const selected = Object.fromEntries(
        Object.entries(mapping)
          .filter(([, column]) => column !== "")
          .map(([key, column]) => [key, Number(column)]),
      );
      const result = await api<PreviewResult>("/lead-imports/preview", {
        method: "POST",
        body: JSON.stringify({
          fileName: file.name,
          csvText,
          mapping: selected,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      setJob(result.data);
      setNotice(result.reused ? "An existing preview was reused safely." : "Preview created. Review invalid rows and duplicate candidates before committing.");
      await loadPage(result.data.id, 1);
    } catch (value) {
      setError(value instanceof Error ? value.message : "The CSV preview could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function commitImport() {
    if (!job || job.status !== "previewed" || committing || job.validRows === 0) return;
    setCommitting(true);
    setError("");
    setNotice("");
    try {
      const result = await api<CommitResult>("/lead-imports/" + job.id + "/commit", { method: "POST" });
      setNotice(
        "Import committed: " + result.data.importedRows + " leads created; " +
        result.data.skippedRows + " rows skipped (invalid or duplicate)." +
        (result.alreadyCommitted ? " The previous result was returned safely." : ""),
      );
      await loadPage(job.id, 1);
    } catch (value) {
      setError(value instanceof Error ? value.message : "The import could not be committed.");
    } finally {
      setCommitting(false);
    }
  }

  useEffect(() => {
    // The import page is intentionally private; the API performs the final authorization check.
    api("/auth/me").catch(() => setError("Sign in to your ClientSphere workspace before importing leads."));
  }, []);

  return (
    <main className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <a href="/" className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</a>
            <p className="text-sm text-slate-500">Lead import</p>
          </div>
          <div className="flex items-center gap-2">
            <a href="/imports/history" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Import history</a>
            <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Back to workspace</a>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">Data operations</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">Import leads from CSV</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Map the columns, preview validation and duplicate candidates, then commit only valid rows.
            Existing records are never merged or overwritten.
          </p>
        </div>

        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}

        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <form onSubmit={(event) => void preview(event)} className="space-y-5">
            <label className="block text-sm font-medium text-slate-800">
              CSV file
              <input
                aria-label="CSV file"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => void chooseFile(event)}
                className="mt-2 block w-full rounded-lg border border-slate-300 p-3 text-sm file:mr-4 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-indigo-700"
              />
              <span className="mt-1 block text-xs font-normal text-slate-400">Maximum 512 KiB, 5,000 data rows and 50 columns.</span>
            </label>

            {headers.length > 0 && (
              <div>
                <h2 className="font-semibold text-slate-900">Map your CSV columns</h2>
                <p className="mt-1 text-xs text-slate-500">We suggest mappings from common header names. Confirm the required first and last name columns.</p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {mappingFields.map((field) => (
                    <label key={field.key} className="block text-sm font-medium text-slate-700">
                      {field.label}{field.required ? " *" : " (optional)"}
                      <select
                        aria-label={field.label + " column"}
                        value={mapping[field.key]}
                        onChange={(event) => setMapping((current) => ({ ...current, [field.key]: event.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">Not mapped</option>
                        {headers.map((header, index) => (
                          <option key={index} value={String(index)}>{header || "Column " + (index + 1)} (column {index + 1})</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <button
              disabled={!file || !csvText || headers.length === 0 || mapping.firstName === "" || mapping.lastName === "" || saving}
              className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? "Preparing preview…" : "Preview import"}
            </button>
          </form>
        </section>

        {job && (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Rows" value={job.totalRows} />
              <Metric label="Ready to import" value={job.validRows} />
              <Metric label="Invalid" value={job.invalidRows} />
              <Metric label="Duplicates to skip" value={job.duplicateRows} />
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="font-semibold text-slate-900">Preview review</h2>
                  <p className="mt-1 text-xs text-slate-500">{job.fileName} · {job.status === "committed" ? "Committed" : "Not committed"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void commitImport()}
                  disabled={job.status !== "previewed" || job.validRows === 0 || committing}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {committing ? "Committing…" : job.status === "committed" ? "Import committed" : "Commit valid rows"}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">CSV row</th>
                      <th className="px-4 py-3">Lead</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">Review result</th>
                      <th className="px-4 py-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((row) => (
                      <tr key={row.id} className="align-top">
                        <td className="px-4 py-3 tabular-nums text-slate-500">{row.rowNumber}</td>
                        <td className="px-4 py-3 font-medium text-slate-800">{[row.data.firstName, row.data.lastName].filter(Boolean).join(" ") || "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{row.data.email || "—"}</td>
                        <td className="px-4 py-3">
                          <Status status={row.status} />
                        </td>
                        <td className="max-w-sm px-4 py-3 text-xs text-slate-600">
                          {row.errors.map((message) => <p key={message}>{message}</p>)}
                          {row.duplicateCandidates.map((candidate, index) => (
                            <p key={index}>
                              {candidate.type === "existing"
                                ? "Existing lead: " + [candidate.firstName, candidate.lastName].filter(Boolean).join(" ") + " (" + candidate.email + ")"
                                : candidate.type === "row"
                                  ? "Same email appears on CSV row " + candidate.rowNumber + "."
                                  : "Another import created this email before commit."}
                            </p>
                          ))}
                          {row.status === "valid" && "No validation errors or exact-email duplicates."}
                          {row.status === "imported" && "Created lead ID: " + row.importedLeadId}
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-400">No rows on this page.</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4">
                <p className="text-xs text-slate-500">Page {page} of {totalPages} · Duplicate rows are skipped, not merged.</p>
                <div className="flex gap-2">
                  <button type="button" disabled={page <= 1} onClick={() => void loadPage(job.id, page - 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 disabled:opacity-40">Previous</button>
                  <button type="button" disabled={page >= totalPages} onClick={() => void loadPage(job.id, page + 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 disabled:opacity-40">Next</button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

function Status({ status }: { status: ImportRow["status"] }) {
  const label = status === "valid" ? "Ready" :
    status === "invalid" ? "Invalid" :
      status === "duplicate" ? "Duplicate" : "Imported";
  const styles = status === "valid" ? "bg-emerald-50 text-emerald-700" :
    status === "invalid" ? "bg-rose-50 text-rose-700" :
      status === "duplicate" ? "bg-amber-50 text-amber-800" : "bg-indigo-50 text-indigo-700";
  return <span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-semibold " + styles}>{label}</span>;
}

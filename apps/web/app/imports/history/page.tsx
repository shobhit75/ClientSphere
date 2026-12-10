"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api";

type Session = { role: string };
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
  rowsPurgedAt: string | null;
  retentionExpired: boolean;
};
type HistoryResult = {
  data: Job[];
  meta: { page: number; pageSize: number; total: number };
};
type RetentionSettings = {
  retentionDays: number;
  minimumRetentionDays: number;
  maximumRetentionDays: number;
  pendingImportCount: number;
  pendingRowCount: number;
};

function dateLabel(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "—";
}

export default function ImportHistoryPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [retention, setRetention] = useState<RetentionSettings | null>(null);
  const [retentionDays, setRetentionDays] = useState("90");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canManage = session?.role === "crm_admin" || session?.role === "sales_manager";

  const load = useCallback(async () => {
    const current = await api<Session>("/auth/me");
    setSession(current);
    const history = await api<HistoryResult>("/lead-imports?page=1&pageSize=50");
    setJobs(history.data);
    if (current.role === "crm_admin" || current.role === "sales_manager") {
      const policy = await api<{ data: RetentionSettings }>("/lead-imports/retention");
      setRetention(policy.data);
      setRetentionDays(String(policy.data.retentionDays));
    }
  }, []);

  useEffect(() => {
    load()
      .catch((value: unknown) => setError(value instanceof Error ? value.message : "Import history could not be loaded."))
      .finally(() => setLoading(false));
  }, [load]);

  async function savePolicy() {
    const parsed = Number(retentionDays);
    if (!Number.isInteger(parsed) || parsed < 30 || parsed > 365 || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ data: { retentionDays: number } }>("/lead-imports/retention", {
        method: "PUT",
        body: JSON.stringify({ retentionDays: parsed }),
      });
      setNotice("Import row-data retention is now " + result.data.retentionDays + " days. The new policy also applies to older import records.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Retention policy could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function purgeExpired() {
    if (!retention || purging || retention.pendingImportCount === 0) return;
    const approved = window.confirm(
      "Purge row-level import data for " + retention.pendingImportCount +
      " expired import(s)? Import summaries, audit events and leads already created will remain."
    );
    if (!approved) return;
    setPurging(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ data: { purgedImportCount: number; purgedRowCount: number } }>("/lead-imports/retention/purge", {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      });
      setNotice("Purged row data from " + result.data.purgedImportCount + " import(s) and " + result.data.purgedRowCount + " row(s). Import history and created leads were preserved.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Expired import data could not be purged.");
    } finally {
      setPurging(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <a href="/" className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</a>
            <p className="text-sm text-slate-500">Data operations</p>
          </div>
          <div className="flex items-center gap-2">
            <a href="/imports/leads" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">New import</a>
            <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Workspace</a>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">CSV operations</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">Import history</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">Review previous imports, their outcomes and the lifecycle of retained row-level preview data.</p>
        </div>

        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}

        {canManage && retention && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Import data retention</h2>
                <p className="mt-1 max-w-2xl text-sm text-slate-500">
                  The policy controls how long import row payloads, validation details and duplicate candidates remain available. History summaries and imported leads are retained.
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 px-4 py-3">
                <p className="text-xs text-slate-500">Expired imports awaiting cleanup</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{retention.pendingImportCount}</p>
                <p className="text-xs text-slate-500">{retention.pendingRowCount} row payloads</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-end gap-3">
              <label className="block text-sm font-medium text-slate-700">
                Retain row data for
                <select
                  aria-label="Import row retention days"
                  value={retentionDays}
                  onChange={(event) => setRetentionDays(event.target.value)}
                  className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  {[30, 60, 90, 180, 365].map((days) => <option key={days} value={days}>{days} days</option>)}
                </select>
              </label>
              <button type="button" disabled={saving || Number(retentionDays) === retention.retentionDays} onClick={() => void savePolicy()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                {saving ? "Saving…" : "Save policy"}
              </button>
              <button type="button" disabled={purging || retention.pendingImportCount === 0} onClick={() => void purgeExpired()} className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                {purging ? "Purging…" : "Purge expired row data"}
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Default: 90 days. Allowed range: {retention.minimumRetentionDays}–{retention.maximumRetentionDays} days. Cleanup is an explicit manager action; changing the policy does not immediately delete data.
            </p>
          </section>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading import history…</div>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="font-semibold text-slate-900">Recent imports</h2>
              <p className="mt-1 text-xs text-slate-500">{jobs.length} shown · history remains available after row-data cleanup</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">File</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Rows</th>
                    <th className="px-4 py-3">Imported</th>
                    <th className="px-4 py-3">Skipped</th>
                    <th className="px-4 py-3">Row data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td className="px-4 py-3 font-medium text-slate-800">{job.fileName}</td>
                      <td className="px-4 py-3 text-slate-600">{dateLabel(job.createdAt)}</td>
                      <td className="px-4 py-3 text-slate-600">{job.status === "committed" ? "Committed" : "Previewed"}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">{job.totalRows}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">{job.importedRows}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">{job.skippedRows}</td>
                      <td className="px-4 py-3">
                        {job.rowsPurgedAt ? (
                          <span className="text-xs font-semibold text-slate-500">Purged</span>
                        ) : job.retentionExpired ? (
                          <span className="text-xs font-semibold text-amber-700">Expired · cleanup pending</span>
                        ) : (
                          <span className="text-xs text-emerald-700">Retained</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {jobs.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">No imports have been recorded for this account.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              Import payloads are tenant-scoped. Non-manager users see only the imports they created.
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

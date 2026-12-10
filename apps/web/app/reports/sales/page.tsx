"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../../../lib/api";

type ReportRange = "7d" | "30d" | "90d" | "365d";
type CurrencyTotal = {
  currency: string;
  opportunityCount: number;
  amount: string;
  weightedAmount: string;
};
type StageRow = {
  currency: string;
  pipeline: string;
  stage: string;
  outcome: "open" | "won" | "lost";
  opportunityCount: number;
  amount: string;
};
type SalesReport = {
  scope: "organization" | "personal_and_shared";
  range: ReportRange;
  windowDays: number;
  pipeline: {
    openOpportunityCount: number;
    openAmountByCurrency: CurrencyTotal[];
    stages: StageRow[];
  };
  outcomes: {
    wonCount: number;
    lostCount: number;
    closedCount: number;
    winRatePercent: number;
    basis: string;
  };
  leads: {
    createdInWindow: number;
    currentStatusByCreatedCohort: Record<"new" | "contacted" | "qualified" | "unqualified" | "converted", number>;
    statusBasis: string;
  };
  tasks: {
    createdInWindow: number;
    completedAmongCreated: number;
    openAmongCreated: number;
    completionRatePercent: number;
    basis: string;
  };
};

const ranges: { value: ReportRange; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "365d", label: "Last 12 months" },
];

const statusLabels: Record<string, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  unqualified: "Unqualified",
  converted: "Converted",
};

function money(value: string, currency: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return currency + " " + value;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{value}</p>
      <p className="mt-2 text-xs text-slate-500">{detail}</p>
    </article>
  );
}

export default function SalesReportsPage() {
  const [range, setRange] = useState<ReportRange>("30d");
  const [report, setReport] = useState<SalesReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ data: SalesReport }>("/reports/sales?range=" + range);
      setReport(result.data);
    } catch (value) {
      setReport(null);
      setError(value instanceof Error ? value.message : "Sales reporting is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => { void loadReport(); }, [loadReport]);

  const totalLeadStatuses = report
    ? Object.values(report.leads.currentStatusByCreatedCohort).reduce((total, count) => total + count, 0)
    : 0;

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</p>
            <h1 className="mt-1 text-lg font-semibold text-slate-900">Sales reports</h1>
          </div>
          <nav aria-label="Report navigation" className="flex flex-wrap gap-2">
            <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Workspace</a>
            <a href="/opportunities" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Opportunities</a>
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-7 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold text-slate-900">Sales performance</h2>
            <p className="mt-1 text-sm text-slate-500">Pipeline, closed-deal outcomes, lead status and task follow-through.</p>
          </div>
          <label className="text-sm font-medium text-slate-700">
            Reporting window
            <select
              aria-label="Reporting window"
              value={range}
              onChange={(event) => setRange(event.target.value as ReportRange)}
              className="ml-3 rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              {ranges.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        </div>

        {error && (
          <section role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-semibold">Report could not be loaded</p>
            <p className="mt-1">{error}</p>
            {error.toLowerCase().includes("sign in") || (valueIsUnauthorized(error)) ? (
              <a href="/" className="mt-2 inline-block font-semibold underline">Return to sign in</a>
            ) : (
              <button onClick={() => void loadReport()} className="mt-2 font-semibold underline">Try again</button>
            )}
          </section>
        )}

        {loading && <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading sales report…</p>}

        {!loading && report && (
          <>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              {report.scope === "organization" ? "Organization-wide report" : "Your owned and shared opportunities; your leads and assigned tasks"}
              <span className="ml-2 font-normal normal-case tracking-normal">· Last {report.windowDays} days for lead and task cohorts</span>
            </p>

            <section aria-label="Sales summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard label="Open opportunities" value={String(report.pipeline.openOpportunityCount)} detail="Currently open in your visible pipeline scope" />
              <MetricCard label="Closed-deal win rate" value={report.outcomes.winRatePercent.toFixed(2) + "%"} detail={report.outcomes.wonCount + " won · " + report.outcomes.lostCount + " lost"} />
              <MetricCard label="Leads created" value={String(report.leads.createdInWindow)} detail={"Last " + report.windowDays + " days"} />
              <MetricCard label="Task completion" value={report.tasks.completionRatePercent.toFixed(2) + "%"} detail={report.tasks.completedAmongCreated + " completed of " + report.tasks.createdInWindow + " created"} />
            </section>

            <section className="grid items-start gap-6 lg:grid-cols-2">
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="font-semibold text-slate-900">Open pipeline value</h3><p className="mt-1 text-xs text-slate-500">Amounts are kept separate by currency.</p></div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">{report.pipeline.openOpportunityCount} open deals</span>
                </div>
                {report.pipeline.openAmountByCurrency.length === 0 ? (
                  <p className="mt-6 text-sm text-slate-400">No open opportunities in this reporting scope.</p>
                ) : (
                  <div className="mt-5 space-y-4">
                    {report.pipeline.openAmountByCurrency.map((item) => (
                      <div key={item.currency} className="rounded-xl bg-slate-50 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm font-medium text-slate-600">{item.currency} · {item.opportunityCount} deals</span>
                          <span className="text-lg font-semibold text-slate-900">{money(item.amount, item.currency)}</span>
                        </div>
                        <p className="mt-2 text-xs text-slate-500">Probability-weighted: {money(item.weightedAmount, item.currency)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </article>

              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-semibold text-slate-900">Lead status mix</h3>
                <p className="mt-1 text-xs text-slate-500">Current status of leads created in the selected period.</p>
                <div className="mt-5 space-y-4">
                  {Object.entries(report.leads.currentStatusByCreatedCohort).map(([status, count]) => {
                    const percentage = totalLeadStatuses ? (count / totalLeadStatuses) * 100 : 0;
                    return (
                      <div key={status}>
                        <div className="mb-1 flex justify-between text-sm">
                          <span className="text-slate-600">{statusLabels[status] || status}</span>
                          <span className="font-medium text-slate-800">{count}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-indigo-500" style={{ width: percentage + "%" }} />
                        </div>
                      </div>
                    );
                  })}
                  {totalLeadStatuses === 0 && <p className="text-sm text-slate-400">No leads were created during this period.</p>}
                </div>
              </article>
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h3 className="font-semibold text-slate-900">Pipeline stage distribution</h3>
                <p className="mt-1 text-xs text-slate-500">Current opportunity counts and values by stage and currency.</p>
              </div>
              {report.pipeline.stages.length === 0 ? (
                <p className="p-6 text-sm text-slate-400">No opportunities are visible in this workspace.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr><th className="px-5 py-3">Pipeline</th><th className="px-5 py-3">Stage</th><th className="px-5 py-3">Outcome</th><th className="px-5 py-3 text-right">Deals</th><th className="px-5 py-3 text-right">Value</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.pipeline.stages.map((stage) => (
                        <tr key={[stage.pipeline, stage.stage, stage.currency].join(":")}>
                          <td className="px-5 py-3 text-slate-600">{stage.pipeline}</td>
                          <td className="px-5 py-3 font-medium text-slate-900">{stage.stage}</td>
                          <td className="px-5 py-3 capitalize text-slate-600">{stage.outcome}</td>
                          <td className="px-5 py-3 text-right tabular-nums">{stage.opportunityCount}</td>
                          <td className="px-5 py-3 text-right font-medium tabular-nums">{money(stage.amount, stage.currency)} <span className="text-xs font-normal text-slate-400">{stage.currency}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-semibold text-slate-900">Closed-deal outcomes</h3>
                <p className="mt-1 text-xs text-slate-500">All currently closed opportunities in the visible scope.</p>
                <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-2xl font-semibold">{report.outcomes.wonCount}</p><p className="text-xs text-slate-500">Won</p></div>
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-2xl font-semibold">{report.outcomes.lostCount}</p><p className="text-xs text-slate-500">Lost</p></div>
                  <div className="rounded-lg bg-slate-50 p-3"><p className="text-2xl font-semibold">{report.outcomes.closedCount}</p><p className="text-xs text-slate-500">Closed</p></div>
                </div>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-semibold text-slate-900">Task follow-through</h3>
                <p className="mt-1 text-xs text-slate-500">Tasks created in the selected reporting window.</p>
                <div className="mt-4 flex items-end justify-between gap-4">
                  <div><p className="text-3xl font-semibold">{report.tasks.completedAmongCreated}</p><p className="text-xs text-slate-500">Completed</p></div>
                  <div className="text-right"><p className="text-3xl font-semibold">{report.tasks.openAmongCreated}</p><p className="text-xs text-slate-500">Still open</p></div>
                </div>
              </article>
            </section>

            <p className="text-xs leading-5 text-slate-400">
              Definitions: win rate uses currently closed deals (won ÷ [won + lost]) and is not limited to the selected time window. Lead status mix shows the latest status of leads created during the window; no stage-transition history is assumed. Task completion is measured among tasks created during the window.
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function valueIsUnauthorized(message: string): boolean {
  return message.toLowerCase().includes("session") || message.toLowerCase().includes("unauthorized");
}

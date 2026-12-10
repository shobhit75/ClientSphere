"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";

type Session = { role: string };
type Action =
  | { type: "create_task"; subject: string; body?: string; dueInHours: number }
  | { type: "set_lead_status"; status: string };
type Condition =
  | { field: "status"; operator: "eq" | "neq"; value: string }
  | { field: "source"; operator: "eq" | "neq" | "contains"; value: string }
  | { field: "hasCompany"; operator: "eq" | "neq"; value: boolean };
type Automation = {
  id: string;
  name: string;
  triggerType: "lead.created" | "lead.status_changed";
  conditions: Condition[];
  action: Action;
  delaySeconds: number;
  isEnabled: boolean;
  version: number;
  createdAt: string;
};
type Execution = {
  id: string;
  automationId: string;
  automationName: string;
  eventType: string;
  leadId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "skipped";
  attemptCount: number;
  maxAttempts: number;
  runAfter: string;
  lastError: string | null;
  result: unknown;
  createdAt: string;
};
type ExecutionResult = { data: Execution[]; meta: { page: number; pageSize: number; total: number } };

const statuses = ["new", "contacted", "qualified", "unqualified", "converted"];

function dateLabel(value: string): string {
  return new Date(value).toLocaleString();
}

function statusStyle(status: Execution["status"]): string {
  if (status === "succeeded") return "bg-emerald-50 text-emerald-700";
  if (status === "failed") return "bg-rose-50 text-rose-700";
  if (status === "running") return "bg-indigo-50 text-indigo-700";
  if (status === "skipped") return "bg-slate-100 text-slate-600";
  return "bg-amber-50 text-amber-800";
}

export default function AutomationsPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState<Automation["triggerType"]>("lead.created");
  const [conditionStatus, setConditionStatus] = useState("");
  const [actionType, setActionType] = useState<Action["type"]>("create_task");
  const [taskSubject, setTaskSubject] = useState("Follow up with new lead");
  const [taskDueHours, setTaskDueHours] = useState("24");
  const [targetStatus, setTargetStatus] = useState("contacted");
  const [delaySeconds, setDelaySeconds] = useState("0");
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canManage = session?.role === "crm_admin" || session?.role === "sales_manager";

  const load = useCallback(async () => {
    const current = await api<Session>("/auth/me");
    setSession(current);
    const [rules, history] = await Promise.all([
      api<{ data: Automation[] }>("/automations"),
      api<ExecutionResult>("/automations/executions?page=1&pageSize=30"),
    ]);
    setAutomations(rules.data);
    setExecutions(history.data);
  }, []);

  useEffect(() => {
    load()
      .catch((value: unknown) => setError(value instanceof Error ? value.message : "Workflow automations could not be loaded."))
      .finally(() => setLoading(false));
  }, [load]);

  async function createAutomation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const conditions: Condition[] = conditionStatus
        ? [{ field: "status", operator: "eq", value: conditionStatus }]
        : [];
      const action: Action = actionType === "create_task"
        ? {
            type: "create_task",
            subject: taskSubject,
            dueInHours: Number(taskDueHours),
          }
        : { type: "set_lead_status", status: targetStatus };
      await api("/automations", {
        method: "POST",
        body: JSON.stringify({
          name,
          triggerType,
          conditions,
          action,
          delaySeconds: Number(delaySeconds),
          isEnabled: true,
        }),
      });
      setName("");
      setNotice("Automation created. Matching lead events will be queued automatically.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "The automation could not be created.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleAutomation(rule: Automation) {
    if (updatingId) return;
    setUpdatingId(rule.id);
    setError("");
    setNotice("");
    try {
      await api("/automations/" + rule.id, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: rule.version, isEnabled: !rule.isEnabled }),
      });
      setNotice(rule.isEnabled ? "Automation disabled." : "Automation enabled.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "The automation could not be updated.");
    } finally {
      setUpdatingId("");
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <a href="/" className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</a>
            <p className="text-sm text-slate-500">Workflow operations</p>
          </div>
          <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Back to workspace</a>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">Assessment 07</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">Workflow automation</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Configure tenant-scoped lead triggers, simple conditions, allowlisted actions and optional delays.
            Every execution is recorded with bounded retries and loop protection.
          </p>
        </div>

        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}

        {canManage && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-slate-900">Create an automation</h2>
            <p className="mt-1 text-sm text-slate-500">Conditions use AND logic. An empty condition list matches every event of the selected type.</p>
            <form onSubmit={(event) => void createAutomation(event)} className="mt-5 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">
                  Automation name
                  <input aria-label="Automation name" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Trigger event
                  <select aria-label="Trigger event" value={triggerType} onChange={(event) => setTriggerType(event.target.value as Automation["triggerType"])} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                    <option value="lead.created">Lead created</option>
                    <option value="lead.status_changed">Lead status changed</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">
                  Optional condition: lead status
                  <select aria-label="Condition status" value={conditionStatus} onChange={(event) => setConditionStatus(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                    <option value="">Any status</option>
                    {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
                  </select>
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Action
                  <select aria-label="Action type" value={actionType} onChange={(event) => setActionType(event.target.value as Action["type"])} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                    <option value="create_task">Create a lead task</option>
                    <option value="set_lead_status">Change lead status</option>
                  </select>
                </label>
              </div>

              {actionType === "create_task" ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block text-sm font-medium text-slate-700">
                    Task subject
                    <input aria-label="Task subject" value={taskSubject} onChange={(event) => setTaskSubject(event.target.value)} required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Task due in hours
                    <input aria-label="Task due in hours" type="number" min="0" max="720" step="1" value={taskDueHours} onChange={(event) => setTaskDueHours(event.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                </div>
              ) : (
                <label className="block max-w-sm text-sm font-medium text-slate-700">
                  New lead status
                  <select aria-label="New lead status" value={targetStatus} onChange={(event) => setTargetStatus(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                    {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
                  </select>
                </label>
              )}

              <label className="block max-w-sm text-sm font-medium text-slate-700">
                Delay before action (seconds)
                <input aria-label="Delay before action (seconds)" type="number" min="0" max="86400" step="1" value={delaySeconds} onChange={(event) => setDelaySeconds(event.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>

              <button disabled={saving || !name.trim() || (actionType === "create_task" && !taskSubject.trim())} className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                {saving ? "Creating…" : "Create automation"}
              </button>
            </form>
          </section>
        )}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Automation rules</h2>
            <p className="mt-1 text-xs text-slate-500">{automations.length} rules in this organization</p>
          </div>
          {loading ? (
            <p className="p-6 text-sm text-slate-500">Loading automation rules…</p>
          ) : automations.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-400">No automation rules have been configured.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {automations.map((rule) => (
                <article key={rule.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <h3 className="font-medium text-slate-900">{rule.name}</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      {rule.triggerType} → {rule.action.type === "create_task" ? "create task" : "set lead status"}
                      {rule.conditions.length ? " · " + rule.conditions.length + " condition(s)" : " · all matching leads"}
                      {rule.delaySeconds ? " · delayed " + rule.delaySeconds + "s" : " · immediate"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={rule.isEnabled ? "rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700" : "rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"}>
                      {rule.isEnabled ? "Enabled" : "Disabled"}
                    </span>
                    {canManage && <button type="button" disabled={updatingId === rule.id} onClick={() => void toggleAutomation(rule)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                      {updatingId === rule.id ? "Saving…" : rule.isEnabled ? "Disable" : "Enable"}
                    </button>}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Execution history</h2>
            <p className="mt-1 text-xs text-slate-500">The worker retries transient failures with capped exponential backoff, up to five attempts.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Automation</th>
                  <th className="px-4 py-3">Trigger</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Attempts</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Last error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {executions.map((execution) => (
                  <tr key={execution.id}>
                    <td className="px-4 py-3 font-medium text-slate-800">{execution.automationName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{execution.eventType}</td>
                    <td className="px-4 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-semibold " + statusStyle(execution.status)}>{execution.status}</span></td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{execution.attemptCount}/{execution.maxAttempts}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{dateLabel(execution.createdAt)}</td>
                    <td className="max-w-sm px-4 py-3 text-xs text-rose-700">{execution.lastError || "—"}</td>
                  </tr>
                ))}
                {executions.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">No workflow executions have been recorded.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <p className="text-xs text-slate-500">
          Available triggers: lead created and lead status changed. Available actions: create a task and set lead status.
          Automated events are tenant-scoped; generated status changes carry a bounded ancestry path to prevent cycles.
        </p>
      </div>
    </main>
  );
}

"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

type Account = { configured: boolean; connected: boolean; email: string | null };
type Schedule = {
  id: string; subject: string; body: string; recipients: string[]; recurrence: string;
  recurrenceEndsAt: string | null; nextRunAt: string; status: string; attempts: number;
  lastError: string | null; lastSentAt: string | null;
};
type LogEntry = { id: string; outcome: string; error: string | null; attemptedAt: string };

const recurrenceLabels: Record<string, string> = {
  none: "One time", daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly",
};
const statusStyles: Record<string, string> = {
  scheduled: "bg-indigo-50 text-indigo-700", processing: "bg-amber-50 text-amber-700",
  completed: "bg-emerald-50 text-emerald-700", failed: "bg-rose-50 text-rose-700",
  cancelled: "bg-slate-100 text-slate-500",
};
const inputClass = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "—";
}

export function MailAutomation() {
  const [account, setAccount] = useState<Account | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [logs, setLogs] = useState<Record<string, LogEntry[]>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [gmail, setGmail] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [recipients, setRecipients] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [recurrence, setRecurrence] = useState("none");
  const [endsAt, setEndsAt] = useState("");

  const load = useCallback(async () => {
    try {
      const [acc, list] = await Promise.all([
        api<{ data: Account }>("/mail-automation/account"),
        api<{ data: Schedule[] }>("/mail-automation/schedules"),
      ]);
      setAccount(acc.data);
      setSchedules(list.data);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not load mail automation."); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await action(); await load(); } catch (caught) { setError(caught instanceof Error ? caught.message : "The request failed."); }
    finally { setBusy(false); }
  }

  const connect = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api("/mail-automation/account", { method: "PUT", body: JSON.stringify({ email: gmail, appPassword }) });
      setAppPassword("");
    });
  };

  const create = (event: FormEvent) => {
    event.preventDefault();
    const list = recipients.split(/[\s,;]+/).filter(Boolean);
    void run(async () => {
      await api("/mail-automation/schedules", { method: "POST", body: JSON.stringify({
        subject, body, recipients: list,
        scheduledAt: new Date(scheduledAt).toISOString(),
        recurrence,
        recurrenceEndsAt: endsAt && recurrence !== "none" ? new Date(endsAt).toISOString() : null,
      }) });
      setSubject(""); setBody(""); setRecipients(""); setScheduledAt(""); setRecurrence("none"); setEndsAt("");
    });
  };

  const showLog = (id: string) => void run(async () => {
    const result = await api<{ data: LogEntry[] }>("/mail-automation/schedules/" + id + "/log");
    setLogs((current) => ({ ...current, [id]: result.data }));
  });

  return (
    <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 lg:col-span-2">{error}</p>}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold">Mail automation</h2>
          <p className="text-xs text-slate-500">Scheduled and recurring email sent from your connected Gmail account.</p>
        </div>
        <div className="divide-y divide-slate-100">
          {schedules.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No scheduled mail yet.</p> : schedules.map((item) => (
            <article key={item.id} className="space-y-2 px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{item.subject}</p>
                  <p className="mt-1 text-sm text-slate-500">To {item.recipients.join(", ")}</p>
                </div>
                <span className={"rounded-full px-2.5 py-1 text-xs font-medium " + (statusStyles[item.status] || statusStyles.cancelled)}>{item.status}</span>
              </div>
              <p className="text-xs text-slate-500">
                {recurrenceLabels[item.recurrence]} · {item.status === "scheduled" || item.status === "processing" ? "Next " : "Last due "}{formatDate(item.nextRunAt)} · Last sent {formatDate(item.lastSentAt)}
              </p>
              {item.lastError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">Attempt {item.attempts}: {item.lastError}</p>}
              <div className="flex flex-wrap gap-2 text-xs">
                <button type="button" onClick={() => showLog(item.id)} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">History</button>
                {(item.status === "failed" || item.status === "scheduled") && <button type="button" disabled={busy} onClick={() => void run(() => api("/mail-automation/schedules/" + item.id + "/retry", { method: "POST" }))} className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Send now</button>}
                {(item.status === "scheduled" || item.status === "failed") && <button type="button" disabled={busy} onClick={() => void run(() => api("/mail-automation/schedules/" + item.id, { method: "DELETE" }))} className="rounded-lg border border-rose-200 px-3 py-1.5 text-rose-700 hover:bg-rose-50">Cancel</button>}
              </div>
              {logs[item.id] && (
                <ul className="space-y-1 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                  {logs[item.id].length === 0 ? <li>No attempts yet.</li> : logs[item.id].map((entry) => (
                    <li key={entry.id}>{formatDate(entry.attemptedAt)} — {entry.outcome}{entry.error ? ": " + entry.error : ""}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      </div>

      <div className="space-y-6">
        <form onSubmit={connect} className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Gmail sender</h2>
          {account && !account.configured && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-700">The server has no mail encryption key, so Gmail cannot be connected yet.</p>}
          {account?.connected && <p className="mt-2 text-xs text-emerald-700">Connected as {account.email}. Enter new details to replace them.</p>}
          <p className="mb-4 mt-1 text-xs text-slate-500">Use a Google app password (needs 2-step verification). It is encrypted before it is stored.</p>
          <div className="space-y-3">
            <label className="block text-sm font-medium text-slate-700">Gmail address<input type="email" required value={gmail} onChange={(e) => setGmail(e.target.value)} className={inputClass + " mt-1"} /></label>
            <label className="block text-sm font-medium text-slate-700">App password<input type="password" required autoComplete="off" value={appPassword} onChange={(e) => setAppPassword(e.target.value)} className={inputClass + " mt-1"} /></label>
            <div className="flex gap-2">
              <button disabled={busy || (account !== null && !account.configured)} className="flex-1 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{account?.connected ? "Update" : "Connect"}</button>
              {account?.connected && <button type="button" disabled={busy} onClick={() => void run(() => api("/mail-automation/account", { method: "DELETE" }))} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm hover:bg-slate-50">Disconnect</button>}
            </div>
          </div>
        </form>

        <form onSubmit={create} className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Schedule an email</h2>
          <p className="mb-4 mt-1 text-xs text-slate-500">Times use your browser's time zone.</p>
          <div className="space-y-3">
            <label className="block text-sm font-medium text-slate-700">Recipients<input required value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="a@x.com, b@y.com" className={inputClass + " mt-1"} /></label>
            <label className="block text-sm font-medium text-slate-700">Subject<input required maxLength={255} value={subject} onChange={(e) => setSubject(e.target.value)} className={inputClass + " mt-1"} /></label>
            <label className="block text-sm font-medium text-slate-700">Message<textarea required rows={5} value={body} onChange={(e) => setBody(e.target.value)} className={inputClass + " mt-1"} /></label>
            <label className="block text-sm font-medium text-slate-700">Send at<input type="datetime-local" required value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className={inputClass + " mt-1"} /></label>
            <label className="block text-sm font-medium text-slate-700">Repeat
              <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)} className={inputClass + " mt-1"}>
                {Object.entries(recurrenceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            {recurrence !== "none" && <label className="block text-sm font-medium text-slate-700">Stop repeating after (optional)<input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputClass + " mt-1"} /></label>}
            <button disabled={busy || !account?.connected} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Schedule email</button>
            {account && !account.connected && <p className="text-xs text-slate-500">Connect Gmail above to enable scheduling.</p>}
          </div>
        </form>
      </div>
    </section>
  );
}

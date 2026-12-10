"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";

type Session = { role: string; organization: { name: string } };
type Webhook = {
  id: string; name: string; kind: "lead_capture" | "telephony";
  isEnabled: boolean; version: number; lastReceivedAt: string | null; createdAt: string;
};
type Delivery = {
  id: string; channel: "email" | "calendar"; provider: "sandbox";
  status: "queued" | "running" | "succeeded" | "failed"; attemptCount: number;
  payload: Record<string, unknown>; result: Record<string, unknown> | null;
  lastError: string | null; createdAt: string; finishedAt: string | null;
};
type WebhookList = { data: Webhook[] };
type DeliveryList = { data: Delivery[]; meta: { page: number; pageSize: number; total: number } };

function dateLabel(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "Never";
}
function statusClass(status: Delivery["status"]): string {
  if (status === "succeeded") return "bg-emerald-50 text-emerald-700";
  if (status === "failed") return "bg-rose-50 text-rose-700";
  if (status === "running") return "bg-indigo-50 text-indigo-700";
  return "bg-amber-50 text-amber-800";
}

export default function IntegrationsPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [webhookName, setWebhookName] = useState("");
  const [webhookKind, setWebhookKind] = useState<Webhook["kind"]>("lead_capture");
  const [channel, setChannel] = useState<"email" | "calendar">("email");
  const [emailTo, setEmailTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("Thanks for your interest");
  const [emailText, setEmailText] = useState("This is a sandbox-only follow-up.");
  const [calendarTitle, setCalendarTitle] = useState("Discovery call");
  const [calendarDescription, setCalendarDescription] = useState("");
  const [calendarStart, setCalendarStart] = useState("");
  const [calendarEnd, setCalendarEnd] = useState("");
  const [calendarAttendees, setCalendarAttendees] = useState("");
  const [oneTimeSecret, setOneTimeSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canManage = session?.role === "crm_admin" || session?.role === "sales_manager";

  const load = useCallback(async () => {
    const current = await api<Session>("/auth/me");
    setSession(current);
    if (current.role !== "crm_admin" && current.role !== "sales_manager") {
      setWebhooks([]);
      setDeliveries([]);
      return;
    }
    const [hooks, history] = await Promise.all([
      api<WebhookList>("/integrations/webhooks"),
      api<DeliveryList>("/integrations/deliveries?page=1&pageSize=30"),
    ]);
    setWebhooks(hooks.data);
    setDeliveries(history.data);
  }, []);

  useEffect(() => {
    load()
      .catch((value: unknown) => setError(value instanceof Error ? value.message : "Integrations could not be loaded."))
      .finally(() => setLoading(false));
  }, [load]);

  async function createWebhook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice(""); setOneTimeSecret("");
    try {
      const result = await api<{ data: Webhook; secret: string }>("/integrations/webhooks", {
        method: "POST", body: JSON.stringify({ name: webhookName, kind: webhookKind }),
      });
      setOneTimeSecret(result.secret);
      setWebhookName("");
      setNotice("Webhook created. Copy its one-time key now; it cannot be retrieved after leaving this page.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "The webhook could not be created.");
    } finally { setBusy(false); }
  }

  async function toggleWebhook(webhook: Webhook) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/integrations/webhooks/" + webhook.id, {
        method: "PATCH", body: JSON.stringify({ expectedVersion: webhook.version, isEnabled: !webhook.isEnabled }),
      });
      setNotice(webhook.isEnabled ? "Webhook disabled." : "Webhook enabled.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "The webhook could not be updated.");
    } finally { setBusy(false); }
  }

  async function queueDelivery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const payload = channel === "email"
        ? { channel: "email", to: emailTo, subject: emailSubject, text: emailText }
        : {
            channel: "calendar", title: calendarTitle, description: calendarDescription || undefined,
            startsAt: new Date(calendarStart).toISOString(), endsAt: new Date(calendarEnd).toISOString(),
            attendees: calendarAttendees.split(",").map((item) => item.trim()).filter(Boolean),
          };
      await api("/integrations/deliveries", {
        method: "POST", headers: { "Idempotency-Key": "ui-" + crypto.randomUUID() },
        body: JSON.stringify(payload),
      });
      setNotice(channel === "email"
        ? "Email request queued in the sandbox. No email was sent."
        : "Calendar request queued in the sandbox. No invitation was sent.");
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : "The sandbox delivery could not be queued.");
    } finally { setBusy(false); }
  }

  if (loading) return <main className="grid min-h-screen place-items-center text-slate-500">Loading integrations…</main>;
  if (!session) return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-xl font-semibold">Sign in required</h1>
      <p className="mt-2 text-sm text-slate-500">Sign in to your ClientSphere organization to manage integrations.</p>
      <a href="/" className="mt-4 inline-block text-sm font-medium text-indigo-700 hover:underline">Back to workspace</a>
    </main>
  );
  if (!canManage) return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-xl font-semibold">Integration management is restricted</h1>
      <p className="mt-2 text-sm text-slate-500">Only CRM administrators and sales managers can configure inbound webhooks or queue sandbox deliveries.</p>
      <a href="/" className="mt-4 inline-block text-sm font-medium text-indigo-700 hover:underline">Back to workspace</a>
    </main>
  );

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div><a href="/" className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</a><p className="text-sm text-slate-500">{session.organization.name} · Integration operations</p></div>
          <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Back to workspace</a>
        </div>
      </header>
      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">Assessment 08</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">CRM integrations</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">Manage signed inbound lead and telephony webhooks, then inspect email and calendar sandbox jobs. All records belong to your active organization.</p>
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
        <section className="grid gap-4 sm:grid-cols-3">
          <Metric title="Webhook endpoints" value={String(webhooks.length)} />
          <Metric title="Enabled" value={String(webhooks.filter((item) => item.isEnabled).length)} />
          <Metric title="Sandbox deliveries" value={String(deliveries.length)} />
        </section>
        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold text-slate-900">Inbound webhook endpoints</h2><p className="mt-1 text-xs text-slate-500">Lead capture and telephony events require signed, timestamped requests.</p></div>
            {webhooks.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No webhook endpoints have been configured.</p> : (
              <div className="divide-y divide-slate-100">
                {webhooks.map((webhook) => (
                  <article key={webhook.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                    <div className="min-w-0">
                      <h3 className="font-medium text-slate-900">{webhook.name}</h3>
                      <p className="mt-1 text-xs capitalize text-slate-500">{webhook.kind.replaceAll("_", " ")} · Last event: {dateLabel(webhook.lastReceivedAt)}</p>
                      <code className="mt-2 block break-all text-xs text-slate-500">POST /api/v1/integrations/inbound/{webhook.id}/events</code>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={"rounded-full px-2.5 py-1 text-xs font-medium " + (webhook.isEnabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")}>{webhook.isEnabled ? "Enabled" : "Disabled"}</span>
                      <button disabled={busy} onClick={() => void toggleWebhook(webhook)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">{webhook.isEnabled ? "Disable" : "Enable"}</button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
          <form onSubmit={(event) => void createWebhook(event)} className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">Create an endpoint</h2>
            <p className="mb-4 mt-1 text-xs text-slate-500">A random 256-bit key is shown once. Store it in the sender’s secret manager.</p>
            <div className="space-y-3">
              <Field label="Integration name" value={webhookName} onChange={setWebhookName} required />
              <label className="block text-sm font-medium text-slate-700">Webhook type
                <select aria-label="Webhook type" value={webhookKind} onChange={(event) => setWebhookKind(event.target.value as Webhook["kind"])} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                  <option value="lead_capture">Lead capture</option><option value="telephony">Telephony call events</option>
                </select>
              </label>
              <button disabled={busy || webhookName.trim().length < 2} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Saving…" : "Create webhook"}</button>
            </div>
          </form>
        </section>
        {oneTimeSecret && (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <h2 className="font-semibold text-amber-950">One-time webhook key</h2>
            <p className="mt-1 text-sm text-amber-900">Copy this key now. It is not stored in readable form and cannot be retrieved later.</p>
            <code data-testid="integration-secret" className="mt-3 block break-all rounded-lg border border-amber-200 bg-white p-3 text-sm text-slate-900">{oneTimeSecret}</code>
            <div className="mt-4 rounded-lg border border-amber-200 bg-white p-3">
              <p className="text-xs font-semibold text-slate-700">Request signing format</p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-slate-700">{"X-Integration-Key: <one-time key>\nX-Provider-Event-Id: <stable event id>\nX-Webhook-Timestamp: <Unix seconds>\nX-Webhook-Signature: sha256=<hex digest>\n\nHMAC-SHA256(key, timestamp + \".\" + exact raw JSON body)"}</pre>
              <p className="mt-2 text-xs text-slate-500">Sign the exact bytes sent as the request body. Timestamps more than five minutes from server time are rejected.</p>
            </div>
          </section>
        )}
        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <form onSubmit={(event) => void queueDelivery(event)} className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">Queue a sandbox delivery</h2>
            <p className="mb-4 mt-1 text-xs text-slate-500">This creates a test outbox record. No external service is contacted.</p>
            <div className="space-y-3">
              <label className="block text-sm font-medium text-slate-700">Delivery channel
                <select aria-label="Delivery channel" value={channel} onChange={(event) => setChannel(event.target.value as "email" | "calendar")} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                  <option value="email">Email sandbox</option><option value="calendar">Calendar sandbox</option>
                </select>
              </label>
              {channel === "email" ? (
                <>
                  <Field label="Email recipient" value={emailTo} onChange={setEmailTo} type="email" required />
                  <Field label="Email subject" value={emailSubject} onChange={setEmailSubject} required />
                  <label className="block text-sm font-medium text-slate-700">Email text
                    <textarea aria-label="Email text" value={emailText} onChange={(event) => setEmailText(event.target.value)} required rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                </>
              ) : (
                <>
                  <Field label="Calendar title" value={calendarTitle} onChange={setCalendarTitle} required />
                  <Field label="Starts at" value={calendarStart} onChange={setCalendarStart} type="datetime-local" required />
                  <Field label="Ends at" value={calendarEnd} onChange={setCalendarEnd} type="datetime-local" required />
                  <Field label="Attendee emails (comma separated)" value={calendarAttendees} onChange={setCalendarAttendees} />
                  <label className="block text-sm font-medium text-slate-700">Calendar description
                    <textarea aria-label="Calendar description" value={calendarDescription} onChange={(event) => setCalendarDescription(event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                </>
              )}
              <button disabled={busy || (channel === "email" && (!emailTo || !emailSubject.trim() || !emailText.trim())) || (channel === "calendar" && (!calendarStart || !calendarEnd || new Date(calendarEnd) <= new Date(calendarStart)))} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Queueing…" : "Queue sandbox delivery"}</button>
            </div>
          </form>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold text-slate-900">Delivery history</h2><p className="mt-1 text-xs text-slate-500">Latest {deliveries.length} sandbox outbox records</p></div>
            {deliveries.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No sandbox deliveries have been queued.</p> : (
              <div className="divide-y divide-slate-100">
                {deliveries.map((delivery) => (
                  <article key={delivery.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-medium capitalize text-slate-900">{delivery.channel} sandbox</div><span className={"rounded-full px-2.5 py-1 text-xs font-medium " + statusClass(delivery.status)}>{delivery.status}</span></div>
                    <p className="mt-1 break-all text-xs text-slate-500">{String(delivery.payload.subject ?? delivery.payload.title ?? delivery.payload.to ?? "Sandbox event")}</p>
                    <p className="mt-1 text-xs text-slate-400">{dateLabel(delivery.createdAt)} · {delivery.attemptCount} attempt(s)</p>
                    {delivery.result && <p className="mt-2 text-xs text-emerald-700">{String(delivery.result.message ?? "Sandbox result recorded; no external delivery.")}</p>}
                    {delivery.lastError && <p className="mt-2 text-xs text-rose-700">{delivery.lastError}</p>}
                  </article>
                ))}
              </div>
            )}
          </section>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">Integration safety boundaries</h2>
          <div className="mt-3 grid gap-3 text-sm text-slate-600 md:grid-cols-3">
            <p><strong className="text-slate-800">Signed inbound requests.</strong> API key, unique provider event ID, HMAC signature and a five-minute timestamp window are required.</p>
            <p><strong className="text-slate-800">Tenant isolation.</strong> Management is restricted to the active organization and manager/admin roles.</p>
            <p><strong className="text-slate-800">Sandbox only.</strong> Email and calendar outcomes are simulated. No real message or invitation is sent.</p>
          </div>
        </section>
      </div>
    </main>
  );
}

function Metric({ title, value }: { title: string; value: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-2xl font-semibold text-slate-900">{value}</p></div>;
}
function Field({ label, value, onChange, type = "text", required = false }: {
  label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean;
}) {
  return <label className="block text-sm font-medium text-slate-700">{label}<input type={type} value={value} onChange={(event) => onChange(event.target.value)} required={required} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>;
}

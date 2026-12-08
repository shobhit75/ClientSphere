"use client";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

type Session = {
  user: { id: string; email: string; fullName: string };
  organization: { id: string; name: string };
  role: string;
};
type Lead = {
  id: string; firstName: string; lastName: string; email: string | null;
  companyName: string | null; status: string; score: number;
};
type LeadResponse = { data: Lead[]; meta: { page: number; pageSize: number; total: number } };
const statusLabels: Record<string, string> = {
  new: "New", contacted: "Contacted", qualified: "Qualified", unqualified: "Unqualified", converted: "Converted",
};

export default function HomePage() {
  const [session, setSession] = useState<Session | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [filter, setFilter] = useState("all");

  const loadLeads = useCallback(async () => {
    const query = filter === "all" ? "" : "?status=" + encodeURIComponent(filter);
    const result = await api<LeadResponse>("/leads" + query);
    setLeads(result.data);
  }, [filter]);

  const loadSession = useCallback(async () => {
    try { setSession(await api<Session>("/auth/me")); }
    catch { setSession(null); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadSession(); }, [loadSession]);
  useEffect(() => {
    if (session) loadLeads().catch((value: Error) => setError(value.message));
  }, [session, loadLeads]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const current = await api<Session>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      setSession(current); setPassword("");
    } catch (value) { setError(value instanceof Error ? value.message : "Unable to sign in."); }
    finally { setBusy(false); }
  }

  async function signOut() {
    await api<void>("/auth/logout", { method: "POST" });
    setSession(null); setLeads([]);
  }

  async function addLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await api("/leads", { method: "POST", body: JSON.stringify({
        firstName, lastName, email: leadEmail || undefined, companyName: companyName || undefined,
      }) });
      setFirstName(""); setLastName(""); setLeadEmail(""); setCompanyName("");
      await loadLeads();
    } catch (value) { setError(value instanceof Error ? value.message : "Lead could not be created."); }
    finally { setBusy(false); }
  }

  async function changeStatus(leadId: string, status: string) {
    setError("");
    try {
      await api("/leads/" + leadId, { method: "PATCH", body: JSON.stringify({ status }) });
      await loadLeads();
    } catch (value) { setError(value instanceof Error ? value.message : "Lead could not be updated."); }
  }

  if (loading) return <main className="grid min-h-screen place-items-center text-slate-500">Loading ClientSphere…</main>;
  if (!session) return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-8">
          <p className="text-xs font-semibold uppercase tracking-[.22em] text-indigo-600">ClientSphere</p>
          <h1 className="mt-3 text-3xl font-semibold text-slate-900">Welcome back</h1>
          <p className="mt-2 text-sm text-slate-500">Sign in to your organization workspace.</p>
        </div>
        <form onSubmit={signIn} className="space-y-4">
          <label className="block text-sm font-medium">Work email
            <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-indigo-500" />
          </label>
          <label className="block text-sm font-medium">Password
            <input required type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-indigo-500" />
          </label>
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <p className="mt-6 text-xs text-slate-400">Accounts are provisioned by your CRM administrator. Public self-registration is disabled.</p>
      </section>
    </main>
  );

  const qualified = leads.filter((lead) => lead.status === "qualified").length;
  const converted = leads.filter((lead) => lead.status === "converted").length;
  return (
    <main className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div><p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</p><p className="text-sm text-slate-500">{session.organization.name}</p></div>
          <div className="flex items-center gap-4"><div className="text-right"><p className="text-sm font-semibold">{session.user.fullName}</p><p className="text-xs capitalize text-slate-500">{session.role.replaceAll("_", " ")}</p></div><button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Sign out</button></div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl space-y-7 px-6 py-8">
        <div><h1 className="text-2xl font-semibold">Sales workspace</h1><p className="mt-1 text-sm text-slate-500">Manage prospect records and move work through your sales process.</p></div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <section className="grid gap-4 sm:grid-cols-3">
          <Metric title="Visible leads" value={String(leads.length)} />
          <Metric title="Qualified" value={String(qualified)} />
          <Metric title="Converted" value={String(converted)} />
        </section>
        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div><h2 className="font-semibold">Leads</h2><p className="text-xs text-slate-500">Records are scoped to your active organization.</p></div>
              <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="all">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
            <div className="divide-y divide-slate-100">
              {leads.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No leads match this view yet.</p> : leads.map((lead) => (
                <article key={lead.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div><p className="font-medium">{lead.firstName} {lead.lastName}</p><p className="mt-1 text-sm text-slate-500">{lead.companyName || "No company"}{lead.email ? " · " + lead.email : ""}</p></div>
                  <select aria-label={"Status for " + lead.firstName + " " + lead.lastName} value={lead.status} onChange={(event) => void changeStatus(lead.id, event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                    {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </article>
              ))}
            </div>
          </div>
          <form onSubmit={addLead} className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">Add a lead</h2><p className="mb-4 mt-1 text-xs text-slate-500">New records are created by the API and assigned to your account.</p>
            <div className="space-y-3">
              <Field label="First name" value={firstName} onChange={setFirstName} required />
              <Field label="Last name" value={lastName} onChange={setLastName} required />
              <Field label="Email" value={leadEmail} onChange={setLeadEmail} type="email" />
              <Field label="Company" value={companyName} onChange={setCompanyName} />
              <button disabled={busy} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Create lead</button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
function Metric({ title, value }: { title: string; value: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-3xl font-semibold">{value}</p></div>;
}
function Field({ label, value, onChange, type = "text", required = false }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean }) {
  return <label className="block text-sm font-medium">{label}<input type={type} required={required} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-500" /></label>;
}

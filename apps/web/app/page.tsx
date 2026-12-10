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
type Company = {
  id: string; name: string; website: string | null; industry: string | null;
  phone: string | null; contactCount: number;
};
type ContactCompany = {
  id: string; name: string; relationshipTitle: string | null; isPrimary: boolean;
};
type Contact = {
  id: string; firstName: string; lastName: string; email: string | null;
  phone: string | null; jobTitle: string | null; companies: ContactCompany[];
};
type Collection<T> = { data: T[]; meta: { page: number; pageSize: number; total: number } };
type View = "leads" | "contacts" | "companies";

const statusLabels: Record<string, string> = {
  new: "New", contacted: "Contacted", qualified: "Qualified",
  unqualified: "Unqualified", converted: "Converted",
};

export default function HomePage() {
  const [session, setSession] = useState<Session | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [view, setView] = useState<View>("leads");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [leadCompanyName, setLeadCompanyName] = useState("");
  const [filter, setFilter] = useState("all");
  const [contactFirstName, setContactFirstName] = useState("");
  const [contactLastName, setContactLastName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactJobTitle, setContactJobTitle] = useState("");
  const [contactCompanyIds, setContactCompanyIds] = useState<string[]>([]);
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newCompanyIndustry, setNewCompanyIndustry] = useState("");
  const [newCompanyWebsite, setNewCompanyWebsite] = useState("");

  const loadLeads = useCallback(async () => {
    const query = filter === "all" ? "" : "?status=" + encodeURIComponent(filter);
    const result = await api<Collection<Lead>>("/leads" + query);
    setLeads(result.data);
  }, [filter]);

  const loadDirectory = useCallback(async () => {
    const [contactResult, companyResult] = await Promise.all([
      api<Collection<Contact>>("/contacts"),
      api<Collection<Company>>("/companies"),
    ]);
    setContacts(contactResult.data);
    setCompanies(companyResult.data);
  }, []);

  const loadSession = useCallback(async () => {
    try { setSession(await api<Session>("/auth/me")); }
    catch { setSession(null); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadSession(); }, [loadSession]);
  useEffect(() => {
    if (!session) return;
    loadLeads().catch((value: Error) => setError(value.message));
    loadDirectory().catch((value: Error) => setError(value.message));
  }, [session, loadLeads, loadDirectory]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const current = await api<Session>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      setSession(current); setPassword("");
    } catch (value) { setError(value instanceof Error ? value.message : "Unable to sign in."); }
    finally { setBusy(false); }
  }

  async function signOut() {
    try { await api<void>("/auth/logout", { method: "POST" }); }
    finally { setSession(null); setLeads([]); setContacts([]); setCompanies([]); }
  }

  async function addLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await api("/leads", { method: "POST", body: JSON.stringify({
        firstName, lastName, email: leadEmail || undefined, companyName: leadCompanyName || undefined,
      }) });
      setFirstName(""); setLastName(""); setLeadEmail(""); setLeadCompanyName("");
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

  async function addCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await api("/companies", { method: "POST", body: JSON.stringify({
        name: newCompanyName, industry: newCompanyIndustry || undefined,
        website: newCompanyWebsite || undefined,
      }) });
      setNewCompanyName(""); setNewCompanyIndustry(""); setNewCompanyWebsite("");
      await loadDirectory();
    } catch (value) { setError(value instanceof Error ? value.message : "Company could not be created."); }
    finally { setBusy(false); }
  }

  async function addContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await api("/contacts", {
        method: "POST",
        body: JSON.stringify({
          firstName: contactFirstName, lastName: contactLastName,
          email: contactEmail || undefined, phone: contactPhone || undefined,
          jobTitle: contactJobTitle || undefined, companyIds: contactCompanyIds,
        }),
      });
      setContactFirstName(""); setContactLastName(""); setContactEmail("");
      setContactPhone(""); setContactJobTitle(""); setContactCompanyIds([]);
      await loadDirectory();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Contact could not be created.");
      await loadDirectory().catch(() => undefined);
    } finally { setBusy(false); }
  }

  function toggleContactCompany(companyId: string) {
    setContactCompanyIds((current) => current.includes(companyId)
      ? current.filter((id) => id !== companyId)
      : [...current, companyId]);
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
          <Field label="Work email" value={email} onChange={setEmail} type="email" required />
          <Field label="Password" value={password} onChange={setPassword} type="password" required />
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
        <div><h1 className="text-2xl font-semibold">Sales workspace</h1><p className="mt-1 text-sm text-slate-500">Manage prospect records, customer relationships and company accounts.</p></div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <section className="grid gap-4 sm:grid-cols-3">
          <Metric title="Visible leads" value={String(leads.length)} />
          <Metric title="Qualified" value={String(qualified)} />
          <Metric title="Converted" value={String(converted)} />
        </section>
        <nav aria-label="CRM sections" className="flex flex-wrap gap-2">
          <NavButton active={view === "leads"} onClick={() => setView("leads")}>Leads</NavButton>
          <NavButton active={view === "contacts"} onClick={() => setView("contacts")}>Contacts</NavButton>
          <NavButton active={view === "companies"} onClick={() => setView("companies")}>Companies</NavButton>
          <a href="/imports/leads" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Import leads</a>
          <a href="/opportunities" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Opportunities</a>
          <a href="/reports/sales" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Sales reports</a>
          <a href="/automations" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Workflow automation</a>
          <a href="/integrations" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Integrations</a>
        </nav>

        {view === "leads" && (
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
                    <div><a href={"/leads/" + lead.id} className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline">{lead.firstName} {lead.lastName}</a><p className="mt-1 text-sm text-slate-500">{lead.companyName || "No company"}{lead.email ? " · " + lead.email : ""}</p></div>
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
                <Field label="Company" value={leadCompanyName} onChange={setLeadCompanyName} />
                <button disabled={busy} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Create lead</button>
              </div>
            </form>
          </section>
        )}

        {view === "contacts" && (
          <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4"><h2 className="font-semibold">Contact directory</h2><p className="text-xs text-slate-500">A contact can be associated with multiple companies.</p></div>
              <div className="divide-y divide-slate-100">
                {contacts.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No contacts have been added yet.</p> : contacts.map((contact) => (
                  <article key={contact.id} className="px-5 py-4">
                    <a href={"/contacts/" + contact.id} className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline">{contact.firstName} {contact.lastName}</a>
                    <p className="mt-1 text-sm text-slate-500">{[contact.jobTitle, contact.email, contact.phone].filter(Boolean).join(" · ") || "No contact details"}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {contact.companies.length === 0 ? <span className="text-xs text-slate-400">No company relationships</span> : contact.companies.map((company) => (
                        <span key={company.id} className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs text-indigo-700">{company.name}{company.isPrimary ? " · Primary" : ""}</span>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </div>
            <form onSubmit={addContact} className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold">Add a contact</h2><p className="mb-4 mt-1 text-xs text-slate-500">Select more than one company to create multiple relationships.</p>
              <div className="space-y-3">
                <Field label="First name" value={contactFirstName} onChange={setContactFirstName} required />
                <Field label="Last name" value={contactLastName} onChange={setContactLastName} required />
                <Field label="Email" value={contactEmail} onChange={setContactEmail} type="email" />
                <Field label="Phone" value={contactPhone} onChange={setContactPhone} />
                <Field label="Job title" value={contactJobTitle} onChange={setContactJobTitle} />
                <label className="block text-sm font-medium">Associated companies
                  <select multiple value={contactCompanyIds} onChange={(event) => setContactCompanyIds(Array.from(event.target.selectedOptions, (option) => option.value))} className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                    {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                  </select>
                  <span className="mt-1 block text-xs font-normal text-slate-400">Use Ctrl (Windows) or Command (Mac) to select several.</span>
                </label>
                {companies.length === 0 && <p className="text-xs text-amber-700">Create a company first, then link it to this contact.</p>}
                <button disabled={busy} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Create contact</button>
              </div>
            </form>
          </section>
        )}

        {view === "companies" && (
          <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4"><h2 className="font-semibold">Companies</h2><p className="text-xs text-slate-500">Company profiles show the number of linked contacts.</p></div>
              <div className="divide-y divide-slate-100">
                {companies.length === 0 ? <p className="p-8 text-center text-sm text-slate-400">No companies have been added yet.</p> : companies.map((company) => (
                  <article key={company.id} className="flex items-center justify-between gap-3 px-5 py-4">
                    <div><p className="font-medium">{company.name}</p><p className="mt-1 text-sm text-slate-500">{[company.industry, company.website].filter(Boolean).join(" · ") || "No company details"}</p></div>
                    <span className="whitespace-nowrap rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">{company.contactCount} contacts</span>
                  </article>
                ))}
              </div>
            </div>
            <form onSubmit={addCompany} className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold">Add a company</h2><p className="mb-4 mt-1 text-xs text-slate-500">Company names are unique to your workspace only when you choose to enforce that rule.</p>
              <div className="space-y-3">
                <Field label="Company name" value={newCompanyName} onChange={setNewCompanyName} required />
                <Field label="Industry" value={newCompanyIndustry} onChange={setNewCompanyIndustry} />
                <Field label="Website" value={newCompanyWebsite} onChange={setNewCompanyWebsite} type="url" />
                <button disabled={busy} className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Create company</button>
              </div>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}

function NavButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className={active ? "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white" : "rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"}>{children}</button>;
}

function Metric({ title, value }: { title: string; value: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-3xl font-semibold">{value}</p></div>;
}

function Field({ label, value, onChange, type = "text", required = false }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean }) {
  return <label className="block text-sm font-medium">{label}<input type={type} required={required} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-500" /></label>;
}

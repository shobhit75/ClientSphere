"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { EntityActivityTimeline } from "../../../components/EntityActivityTimeline";
import { api } from "../../../lib/api";

type Session = {
  user: { id: string; fullName: string; email: string };
  organization: { id: string; name: string };
  role: string;
};
type Company = { id: string; name: string; relationshipTitle: string | null; isPrimary: boolean };
type Contact = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  ownerUserId: string | null;
  companies: Company[];
  createdAt: string;
  updatedAt: string;
};

export default function ContactDetailPage() {
  const params = useParams<{ contactId: string }>();
  const contactId = params.contactId;
  const [session, setSession] = useState<Session | null>(null);
  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api<Session>("/auth/me"),
      api<{ data: Contact }>("/contacts/" + contactId),
    ])
      .then(([currentSession, result]) => {
        if (!active) return;
        setSession(currentSession);
        setContact(result.data);
      })
      .catch((value: Error) => { if (active) setError(value.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [contactId]);

  if (loading) return <main className="grid min-h-screen place-items-center text-slate-500">Loading contact…</main>;
  if (error || !session || !contact) return (
    <main className="mx-auto max-w-3xl p-8">
      <a href="/" className="text-sm font-medium text-indigo-600 hover:text-indigo-800">← Back to workspace</a>
      <p role="alert" className="mt-5 rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{error || "The contact could not be loaded."}</p>
    </main>
  );

  return (
    <main className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div>
            <a href="/" className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</a>
            <p className="text-sm text-slate-500">{session.organization.name}</p>
          </div>
          <a href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">Back to workspace</a>
        </div>
      </header>
      <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">Contact profile</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">{contact.firstName} {contact.lastName}</h1>
          <p className="mt-1 text-sm text-slate-500">{contact.jobTitle || "Contact"}{contact.email ? " · " + contact.email : ""}</p>
          <dl className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
            <div><dt className="text-xs text-slate-400">Phone</dt><dd className="mt-1 text-sm text-slate-700">{contact.phone || "Not provided"}</dd></div>
            <div><dt className="text-xs text-slate-400">Companies</dt><dd className="mt-1 flex flex-wrap gap-2 text-sm text-slate-700">
              {contact.companies.length === 0 ? "No company relationships" : contact.companies.map((company) => (
                <span key={company.id} className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs text-indigo-700">
                  {company.name}{company.isPrimary ? " · Primary" : ""}{company.relationshipTitle ? " · " + company.relationshipTitle : ""}
                </span>
              ))}
            </dd></div>
          </dl>
        </section>

        <EntityActivityTimeline
          resourcePath={"/contacts/" + contact.id}
          currentUserId={session.user.id}
          role={session.role}
          recordOwnerId={contact.ownerUserId}
        />
      </div>
    </main>
  );
}

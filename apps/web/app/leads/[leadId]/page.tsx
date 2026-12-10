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
type Lead = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  companyName: string | null;
  jobTitle: string | null;
  source: string;
  status: string;
  score: number;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
};

export default function LeadDetailPage() {
  const params = useParams<{ leadId: string }>();
  const leadId = params.leadId;
  const [session, setSession] = useState<Session | null>(null);
  const [lead, setLead] = useState<Lead | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api<Session>("/auth/me"),
      api<{ data: Lead }>("/leads/" + leadId),
    ])
      .then(([currentSession, result]) => {
        if (!active) return;
        setSession(currentSession);
        setLead(result.data);
      })
      .catch((value: Error) => { if (active) setError(value.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [leadId]);

  if (loading) return <main className="grid min-h-screen place-items-center text-slate-500">Loading lead…</main>;
  if (error || !session || !lead) return (
    <main className="mx-auto max-w-3xl p-8">
      <a href="/" className="text-sm font-medium text-indigo-600 hover:text-indigo-800">← Back to workspace</a>
      <p role="alert" className="mt-5 rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{error || "The lead could not be loaded."}</p>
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
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-indigo-600">Lead profile</p>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">{lead.firstName} {lead.lastName}</h1>
              <p className="mt-1 text-sm text-slate-500">{lead.companyName || "No company"}{lead.jobTitle ? " · " + lead.jobTitle : ""}</p>
            </div>
            <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold capitalize text-indigo-700">{lead.status}</span>
          </div>
          <dl className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3">
            <div><dt className="text-xs text-slate-400">Email</dt><dd className="mt-1 text-sm text-slate-700">{lead.email || "Not provided"}</dd></div>
            <div><dt className="text-xs text-slate-400">Source</dt><dd className="mt-1 text-sm capitalize text-slate-700">{lead.source}</dd></div>
            <div><dt className="text-xs text-slate-400">Lead score</dt><dd className="mt-1 text-sm text-slate-700">{lead.score}</dd></div>
          </dl>
        </section>

        <EntityActivityTimeline
          resourcePath={"/leads/" + lead.id}
          currentUserId={session.user.id}
          role={session.role}
          recordOwnerId={lead.ownerUserId}
        />
      </div>
    </main>
  );
}

"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import { api, ApiError } from "../../../lib/api";

type Session = {
  user: { id: string; fullName: string; email: string };
  organization: { id: string; name: string };
  role: string;
};
type Stage = {
  id: string; name: string; position: number; probability: number;
  isClosedWon: boolean; isClosedLost: boolean; isActive: boolean;
};
type TeamMember = {
  userId: string; name: string; email: string;
  role: "collaborator" | "editor"; addedAt: string;
};
type Opportunity = {
  id: string; name: string; amount: number; currency: string;
  company: { id: string; name: string } | null;
  pipeline: { id: string; name: string };
  stage: {
    id: string; name: string; probability: number;
    isClosedWon: boolean; isClosedLost: boolean;
  };
  owner: { id: string; name: string };
  expectedCloseDate: string | null;
  version: number; team: TeamMember[];
  createdAt: string; updatedAt: string;
};
type PipelineDetail = { data: { stages: Stage[] } };

const managerRoles = ["crm_admin", "sales_manager"];

function dateValue(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

export default function OpportunityDetailPage() {
  const params = useParams<{ opportunityId: string }>();
  const opportunityId = params.opportunityId;
  const [session, setSession] = useState<Session | null>(null);
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("0");
  const [currency, setCurrency] = useState("INR");
  const [expectedCloseDate, setExpectedCloseDate] = useState("");
  const [stageId, setStageId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removingUserId, setRemovingUserId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadOpportunity = useCallback(async () => {
    if (!opportunityId) return;
    const [result, pipelineResult] = await Promise.all([
      api<{ data: Opportunity }>("/opportunities/" + opportunityId),
      api<PipelineDetail>("/pipelines/placeholder").catch(() => null),
    ]);
    const record = result.data;
    const pipeline = pipelineResult;
    setOpportunity(record);
    setName(record.name);
    setAmount(String(record.amount));
    setCurrency(record.currency);
    setExpectedCloseDate(dateValue(record.expectedCloseDate));
    setStageId(record.stage.id);
    if (pipeline?.data?.stages) setStages(pipeline.data.stages);
    else {
      const currentStage: Stage = {
        id: record.stage.id, name: record.stage.name, position: 0,
        probability: record.stage.probability,
        isClosedWon: record.stage.isClosedWon, isClosedLost: record.stage.isClosedLost,
        isActive: true,
      };
      setStages([currentStage]);
    }
  }, [opportunityId]);

  useEffect(() => {
    let active = true;
    api<Session>("/auth/me")
      .then((value) => { if (active) setSession(value); })
      .catch(() => { if (active) setSession(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!session || !opportunityId) return;
    let active = true;
    setLoading(true);
    loadOpportunity()
      .catch((value: Error) => { if (active) setError(value.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session, opportunityId, loadOpportunity]);

  const isManager = Boolean(session && managerRoles.includes(session.role));
  const isOwner = Boolean(session && opportunity && session.user.id === opportunity.owner.id);
  const isEditor = Boolean(session && opportunity?.team.some((member) => member.userId === session.user.id && member.role === "editor"));
  const canEdit = isManager || isOwner || isEditor;
  const canManageTeam = isManager || isOwner;

  function canSelectStage(target: Stage): boolean {
    if (!opportunity || !target.isActive) return target.id === opportunity?.stage.id;
    const closed = opportunity.stage.isClosedWon || opportunity.stage.isClosedLost;
    if (!closed) return true;
    return isManager && !target.isClosedWon && !target.isClosedLost;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opportunity || !canEdit) return;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 0 || Math.round(numericAmount * 100) !== numericAmount * 100) {
      setError("Enter a non-negative amount with at most two decimal places.");
      return;
    }
    const body: Record<string, unknown> = { expectedVersion: opportunity.version };
    if (name.trim() !== opportunity.name) body.name = name.trim();
    if (numericAmount !== opportunity.amount) body.amount = numericAmount;
    if (currency.trim().toUpperCase() !== opportunity.currency) body.currency = currency.trim().toUpperCase();
    if (expectedCloseDate !== dateValue(opportunity.expectedCloseDate)) body.expectedCloseDate = expectedCloseDate || null;
    if (stageId !== opportunity.stage.id) body.stageId = stageId;
    if (Object.keys(body).length === 1) {
      setNotice("There are no changes to save.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api("/opportunities/" + opportunity.id, { method: "PATCH", body: JSON.stringify(body) });
      await loadOpportunity();
      setNotice("Opportunity saved. The displayed version is up to date.");
    } catch (value) {
      if (value instanceof ApiError && value.code === "OPPORTUNITY_VERSION_CONFLICT") {
        await loadOpportunity();
        setNotice("Another user updated this opportunity first. The latest server version has been loaded; review the fields before saving again.");
      } else {
        setError(value instanceof Error ? value.message : "The opportunity could not be saved.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function removeTeamMember(member: TeamMember) {
    if (!opportunity || !canManageTeam || removingUserId) return;
    setRemovingUserId(member.userId);
    setError("");
    setNotice("");
    try {
      await api<void>("/opportunities/" + opportunity.id + "/team/" + member.userId, { method: "DELETE" });
      await loadOpportunity();
      setNotice(member.name + " was removed from the opportunity team.");
    } catch (value) {
      if (value instanceof ApiError && value.code === "OPPORTUNITY_VERSION_CONFLICT") {
        await loadOpportunity();
        setNotice("The opportunity changed while the team was being updated. The latest record has been reloaded.");
      } else {
        setError(value instanceof Error ? value.message : "The team member could not be removed.");
      }
    } finally {
      setRemovingUserId("");
    }
  }

  async function signOut() {
    try { await api<void>("/auth/logout", { method: "POST" }); }
    finally { window.location.href = "/"; }
  }

  if (loading) return <main className="grid min-h-screen place-items-center text-sm text-slate-500">Loading opportunity…</main>;

  if (!session) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-xl font-semibold">Sign in required</h1>
          <p className="mt-2 text-sm text-slate-500">Sign in to your organization to view this opportunity.</p>
          <a href="/" className="mt-5 inline-flex rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">Go to sign in</a>
        </section>
      </main>
    );
  }

  if (!opportunity) {
    return (
      <main className="mx-auto max-w-3xl p-8">
        <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{error || "Opportunity could not be loaded."}</p>
        <a href="/opportunities" className="mt-4 inline-block text-sm font-semibold text-indigo-700">Back to opportunity board</a>
      </main>
    );
  }

  const isClosed = opportunity.stage.isClosedWon || opportunity.stage.isClosedLost;

  return (
    <main className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div><p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</p><p className="text-sm text-slate-500">{session.organization.name}</p></div>
          <div className="flex items-center gap-4">
            <a href="/" className="text-sm text-slate-600 hover:text-indigo-700">CRM workspace</a>
            <a href="/opportunities" className="text-sm font-semibold text-indigo-700">Opportunity board</a>
            <button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Sign out</button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div>
          <a href="/opportunities" className="text-sm font-medium text-indigo-700 hover:text-indigo-900">← Opportunity board</a>
          <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">Opportunity detail</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{opportunity.name}</h1>
              <p className="mt-2 text-sm text-slate-500">{opportunity.pipeline.name} · {opportunity.stage.name} · Version {opportunity.version}</p>
            </div>
            <span className={"rounded-full px-3 py-1.5 text-xs font-semibold " + (opportunity.stage.isClosedWon ? "bg-emerald-100 text-emerald-800" : opportunity.stage.isClosedLost ? "bg-rose-100 text-rose-800" : "bg-indigo-50 text-indigo-700")}>
              {opportunity.stage.isClosedWon ? "Closed won" : opportunity.stage.isClosedLost ? "Closed lost" : "Open"}
            </span>
          </div>
        </div>

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">{notice}</p>}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <form onSubmit={save} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Opportunity information</h2>
                <p className="mt-1 text-xs text-slate-500">Changes are saved against version {opportunity.version}; stale forms are rejected.</p>
              </div>
              {!canEdit && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-500">Read only</span>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">Opportunity name
                <input value={name} onChange={(event) => setName(event.target.value)} disabled={!canEdit} required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 disabled:bg-slate-50" />
              </label>
              <label className="block text-sm font-medium text-slate-700">Amount
                <input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={!canEdit} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 disabled:bg-slate-50" />
              </label>
              <label className="block text-sm font-medium text-slate-700">Currency
                <input value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} disabled={!canEdit} maxLength={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 uppercase disabled:bg-slate-50" />
              </label>
              <label className="block text-sm font-medium text-slate-700">Expected close date
                <input type="date" value={expectedCloseDate} onChange={(event) => setExpectedCloseDate(event.target.value)} disabled={!canEdit} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 disabled:bg-slate-50" />
              </label>
              <label className="block text-sm font-medium text-slate-700">Pipeline stage
                <select value={stageId} onChange={(event) => setStageId(event.target.value)} disabled={!canEdit} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 disabled:bg-slate-50">
                  {stages.map((stage) => (
                    <option key={stage.id} value={stage.id} disabled={!canSelectStage(stage) && stage.id !== opportunity.stage.id}>
                      {stage.name}{stage.isClosedWon ? " · Won" : stage.isClosedLost ? " · Lost" : stage.isActive ? "" : " · Inactive"}
                    </option>
                  ))}
                </select>
                {isClosed && <span className="mt-1 block text-xs text-slate-500">{isManager ? "Choose an open stage to reopen this opportunity." : "Only a CRM administrator or sales manager can reopen a closed opportunity."}</span>}
              </label>
            </div>
            <div className="grid gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2">
              <div><p className="text-xs text-slate-400">Company</p><p className="mt-1 font-medium text-slate-800">{opportunity.company?.name || "No company linked"}</p></div>
              <div><p className="text-xs text-slate-400">Opportunity owner</p><p className="mt-1 font-medium text-slate-800">{opportunity.owner.name}</p></div>
              <div><p className="text-xs text-slate-400">Created</p><p className="mt-1 font-medium text-slate-800">{new Date(opportunity.createdAt).toLocaleString()}</p></div>
              <div><p className="text-xs text-slate-400">Last updated</p><p className="mt-1 font-medium text-slate-800">{new Date(opportunity.updatedAt).toLocaleString()}</p></div>
            </div>
            {canEdit && <div className="flex justify-end border-t border-slate-100 pt-4"><button disabled={saving} className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? "Saving…" : "Save changes"}</button></div>}
          </form>

          <aside className="space-y-5">
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-900">Opportunity team</h2>
              <p className="mt-1 text-xs text-slate-500">Editors can update opportunity fields. Collaborators can view this record.</p>
              <div className="mt-4 space-y-3">
                <div className="rounded-lg bg-indigo-50 p-3">
                  <p className="text-xs text-indigo-600">Owner</p>
                  <p className="mt-1 text-sm font-semibold text-indigo-950">{opportunity.owner.name}</p>
                </div>
                {opportunity.team.length === 0 ? <p className="text-sm text-slate-400">No additional team members.</p> : opportunity.team.map((member) => (
                  <div key={member.userId} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">{member.name}</p>
                      <p className="truncate text-xs text-slate-500">{member.email}</p>
                      <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] capitalize text-slate-600">{member.role}</span>
                    </div>
                    {canManageTeam && <button type="button" disabled={Boolean(removingUserId)} onClick={() => void removeTeamMember(member)} className="shrink-0 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50">{removingUserId === member.userId ? "Removing…" : "Remove"}</button>}
                  </div>
                ))}
              </div>
              {!canManageTeam && <p className="mt-3 text-xs text-slate-400">Only the owner, a sales manager or a CRM administrator can manage team membership.</p>}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-900">Activity and audit</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500">Opportunity changes and team updates are recorded in the API audit log. A user-facing activity timeline for calls, emails, meetings and tasks is a separate milestone and is not represented here as completed.</p>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}

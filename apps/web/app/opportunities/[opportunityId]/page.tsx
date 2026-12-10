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
type Activity = {
  id: string; kind: "task" | "call" | "email" | "meeting" | "note";
  subject: string; body: string | null; dueAt: string | null;
  completedAt: string | null; isCompleted: boolean;
  owner: { id: string; name: string }; createdBy: { id: string; name: string };
  createdAt: string; updatedAt: string; version: number;
};
type TeamCandidate = { id: string; fullName: string; email: string; role: string };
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
  const [activities, setActivities] = useState<Activity[]>([]);
  const [activityKind, setActivityKind] = useState<Activity["kind"]>("task");
  const [activitySubject, setActivitySubject] = useState("");
  const [activityBody, setActivityBody] = useState("");
  const [activityDueAt, setActivityDueAt] = useState("");
  const [activitySaving, setActivitySaving] = useState(false);
  const [activityUpdatingId, setActivityUpdatingId] = useState("");
  const [teamSearch, setTeamSearch] = useState("");
  const [teamCandidates, setTeamCandidates] = useState<TeamCandidate[]>([]);
  const [teamCandidateId, setTeamCandidateId] = useState("");
  const [teamCandidateRole, setTeamCandidateRole] = useState<"collaborator" | "editor">("collaborator");
  const [teamSearching, setTeamSearching] = useState(false);
  const [teamAdding, setTeamAdding] = useState(false);

  const loadOpportunity = useCallback(async () => {
    if (!opportunityId) return;
    const result = await api<{ data: Opportunity }>("/opportunities/" + opportunityId);
    const record = result.data;
    const [pipelineResult, activityResult] = await Promise.all([
      api<PipelineDetail>("/pipelines/" + record.pipeline.id),
      api<{ data: Activity[]; meta: { page: number; pageSize: number; total: number } }>(
        "/opportunities/" + opportunityId + "/activities?page=1&pageSize=100",
      ),
    ]);
    setOpportunity(record);
    setName(record.name);
    setAmount(String(record.amount));
    setCurrency(record.currency);
    setExpectedCloseDate(dateValue(record.expectedCloseDate));
    setStageId(record.stage.id);
    setStages(pipelineResult.data.stages);
    setActivities(activityResult.data);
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

  async function loadTeamCandidates() {
    if (!opportunity || !canManageTeam) return;
    setTeamSearching(true);
    setError("");
    try {
      const result = await api<{ data: TeamCandidate[] }>(
        "/opportunities/" + opportunity.id + "/team/candidates?search=" + encodeURIComponent(teamSearch.trim()),
      );
      setTeamCandidates(result.data);
      setTeamCandidateId(result.data[0]?.id || "");
    } catch (value) {
      setError(value instanceof Error ? value.message : "Team candidates could not be loaded.");
    } finally {
      setTeamSearching(false);
    }
  }

  async function searchTeamCandidates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadTeamCandidates();
  }

  async function addTeamMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opportunity || !canManageTeam || !teamCandidateId || teamAdding) return;
    setTeamAdding(true);
    setError("");
    setNotice("");
    try {
      await api("/opportunities/" + opportunity.id + "/team", {
        method: "POST",
        body: JSON.stringify({ userId: teamCandidateId, role: teamCandidateRole }),
      });
      const added = teamCandidates.find((candidate) => candidate.id === teamCandidateId);
      setTeamCandidateId("");
      await loadOpportunity();
      await loadTeamCandidates();
      setNotice((added?.fullName || "Team member") + " was added to the opportunity.");
    } catch (value) {
      setError(value instanceof Error ? value.message : "The team member could not be added.");
    } finally {
      setTeamAdding(false);
    }
  }

  async function createActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opportunity || !canEdit || !activitySubject.trim() || activitySaving) return;
    setActivitySaving(true);
    setError("");
    setNotice("");
    try {
      const dueAt = activityDueAt ? new Date(activityDueAt).toISOString() : undefined;
      await api("/opportunities/" + opportunity.id + "/activities", {
        method: "POST",
        body: JSON.stringify({
          kind: activityKind,
          subject: activitySubject.trim(),
          body: activityBody.trim() || undefined,
          dueAt,
        }),
      });
      setActivitySubject("");
      setActivityBody("");
      setActivityDueAt("");
      await loadOpportunity();
      setNotice("Activity added to the opportunity timeline.");
    } catch (value) {
      setError(value instanceof Error ? value.message : "The activity could not be created.");
    } finally {
      setActivitySaving(false);
    }
  }

  async function updateTask(activity: Activity, completed: boolean) {
    if (!opportunity || activity.kind !== "task" || activityUpdatingId) return;
    setActivityUpdatingId(activity.id);
    setError("");
    setNotice("");
    try {
      await api("/opportunities/activities/" + activity.id, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: activity.version, completed }),
      });
      await loadOpportunity();
      setNotice(completed ? "Task marked complete." : "Task reopened.");
    } catch (value) {
      if (value instanceof ApiError && value.code === "ACTIVITY_VERSION_CONFLICT") {
        await loadOpportunity();
        setNotice("This activity changed in another session. The latest timeline is loaded; review it before updating again.");
      } else {
        setError(value instanceof Error ? value.message : "The task could not be updated.");
      }
    } finally {
      setActivityUpdatingId("");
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
              {canManageTeam && (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <form onSubmit={searchTeamCandidates} className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-600">Find an organization member
                      <input value={teamSearch} onChange={(event) => setTeamSearch(event.target.value)} placeholder="Search name or email" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                    </label>
                    <button disabled={teamSearching} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">{teamSearching ? "Searching…" : "Search members"}</button>
                  </form>
                  {teamCandidates.length > 0 && (
                    <form onSubmit={addTeamMember} className="mt-3 space-y-2">
                      <label className="block text-xs font-semibold text-slate-600">Member
                        <select aria-label="Team member to add" value={teamCandidateId} onChange={(event) => setTeamCandidateId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                          {teamCandidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.fullName} · {candidate.email}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">Access
                        <select value={teamCandidateRole} onChange={(event) => setTeamCandidateRole(event.target.value as "collaborator" | "editor")} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                          <option value="collaborator">Collaborator · view only</option>
                          <option value="editor">Editor · can edit opportunity</option>
                        </select>
                      </label>
                      <button disabled={teamAdding || !teamCandidateId} className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{teamAdding ? "Adding…" : "Add to team"}</button>
                    </form>
                  )}
                  {teamCandidates.length === 0 && teamSearch && !teamSearching && <p className="mt-2 text-xs text-slate-400">No eligible members found. Current team members are excluded.</p>}
                </div>
              )}
              {!canManageTeam && <p className="mt-3 text-xs text-slate-400">Only the owner, a sales manager or a CRM administrator can manage team membership.</p>}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-900">Activity timeline</h2>
                  <p className="mt-1 text-xs text-slate-500">Tasks, calls, emails, meetings and notes linked to this opportunity.</p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{activities.length}</span>
              </div>
              {canEdit && (
                <form onSubmit={createActivity} className="mt-4 space-y-3 border-b border-slate-100 pb-4">
                  <h3 className="text-sm font-semibold text-slate-800">Log an activity</h3>
                  <label className="block text-xs font-medium text-slate-600">Type
                    <select value={activityKind} onChange={(event) => setActivityKind(event.target.value as Activity["kind"])} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="task">Task</option>
                      <option value="call">Call</option>
                      <option value="email">Email</option>
                      <option value="meeting">Meeting</option>
                      <option value="note">Note</option>
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">Subject
                    <input value={activitySubject} onChange={(event) => setActivitySubject(event.target.value)} required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="e.g. Follow up on the proposal" />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">Details
                    <textarea value={activityBody} onChange={(event) => setActivityBody(event.target.value)} rows={3} maxLength={10000} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Add context or meeting notes…" />
                  </label>
                  {activityKind === "task" && (
                    <label className="block text-xs font-medium text-slate-600">Due date and time
                      <input type="datetime-local" value={activityDueAt} onChange={(event) => setActivityDueAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                    </label>
                  )}
                  <button disabled={activitySaving || !activitySubject.trim()} className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{activitySaving ? "Saving…" : "Add activity"}</button>
                </form>
              )}
              <div className="mt-4 space-y-3">
                {activities.length === 0 ? <p className="py-4 text-center text-sm text-slate-400">No activities yet. Log the first call, task, email, meeting or note.</p> : activities.map((activity) => {
                  const mayUpdate = isManager || canEdit || activity.owner.id === session.user.id || activity.createdBy.id === session.user.id;
                  return (
                    <article key={activity.id} className="rounded-xl border border-slate-100 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-indigo-600">{activity.kind}</p>
                          <h3 className="mt-1 text-sm font-semibold text-slate-900">{activity.subject}</h3>
                        </div>
                        {activity.kind === "task" && (
                          <span className={"rounded-full px-2 py-1 text-[10px] font-semibold " + (activity.isCompleted ? "bg-emerald-100 text-emerald-800" : "bg-amber-50 text-amber-800")}>{activity.isCompleted ? "Completed" : "Open task"}</span>
                        )}
                      </div>
                      {activity.body && <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-600">{activity.body}</p>}
                      <div className="mt-3 space-y-1 text-[11px] text-slate-400">
                        <p>Owner: {activity.owner.name} · Logged by {activity.createdBy.name}</p>
                        <p>{new Date(activity.createdAt).toLocaleString()}{activity.dueAt ? " · Due " + new Date(activity.dueAt).toLocaleString() : ""}</p>
                      </div>
                      {activity.kind === "task" && mayUpdate && (
                        <button type="button" disabled={activityUpdatingId === activity.id} onClick={() => void updateTask(activity, !activity.isCompleted)} className="mt-3 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                          {activityUpdatingId === activity.id ? "Updating…" : activity.isCompleted ? "Reopen task" : "Mark complete"}
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}

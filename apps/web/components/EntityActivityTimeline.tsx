"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";

type ActivityKind = "task" | "call" | "email" | "meeting" | "note";
type Activity = {
  id: string;
  kind: ActivityKind;
  subject: string;
  body: string | null;
  dueAt: string | null;
  completedAt: string | null;
  isCompleted: boolean;
  owner: { id: string; name: string };
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  version: number;
};
type ActivityResponse = {
  data: Activity[];
  meta: { page: number; pageSize: number; total: number };
};

const activityKinds: { value: ActivityKind; label: string }[] = [
  { value: "task", label: "Task" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "meeting", label: "Meeting" },
  { value: "note", label: "Note" },
];

function displayDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function EntityActivityTimeline({
  resourcePath,
  currentUserId,
  role,
  recordOwnerId,
}: {
  resourcePath: string;
  currentUserId: string;
  role: string;
  recordOwnerId: string | null;
}) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [meta, setMeta] = useState<ActivityResponse["meta"]>({ page: 1, pageSize: 10, total: 0 });
  const [page, setPage] = useState(1);
  const [kindFilter, setKindFilter] = useState("all");
  const [kind, setKind] = useState<ActivityKind>("task");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const isManager = role === "crm_admin" || role === "sales_manager";
  const canCreate = isManager || (role === "sales_rep" && recordOwnerId === currentUserId);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: "10" });
      if (kindFilter !== "all") query.set("kind", kindFilter);
      const result = await api<ActivityResponse>(resourcePath + "/activities?" + query.toString());
      setActivities(result.data);
      setMeta(result.meta);
    } catch (value) {
      setError(value instanceof Error ? value.message : "The activity timeline could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [kindFilter, page, resourcePath]);

  useEffect(() => { void load(); }, [load]);

  async function addActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || !subject.trim() || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api(resourcePath + "/activities", {
        method: "POST",
        body: JSON.stringify({
          kind,
          subject: subject.trim(),
          body: body.trim() || undefined,
          dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
        }),
      });
      setSubject("");
      setBody("");
      setDueAt("");
      setKind("task");
      if (page !== 1) setPage(1);
      else await load();
      setNotice("Activity added to the timeline.");
    } catch (value) {
      setError(value instanceof Error ? value.message : "The activity could not be created.");
    } finally {
      setSaving(false);
    }
  }

  function canUpdate(activity: Activity): boolean {
    return canCreate || activity.owner.id === currentUserId || activity.createdBy.id === currentUserId;
  }

  async function toggleTask(activity: Activity) {
    if (activity.kind !== "task" || !canUpdate(activity) || updatingId) return;
    setUpdatingId(activity.id);
    setError("");
    setNotice("");
    try {
      await api<{ data: Activity }>("/activities/" + activity.id, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: activity.version, completed: !activity.isCompleted }),
      });
      await load();
      setNotice(activity.isCompleted ? "Task reopened." : "Task marked complete.");
    } catch (value) {
      if (value instanceof ApiError && value.code === "ACTIVITY_VERSION_CONFLICT") {
        await load();
        setNotice("Another user changed this task first. The latest version has been reloaded.");
      } else {
        setError(value instanceof Error ? value.message : "The task could not be updated.");
      }
    } finally {
      setUpdatingId("");
    }
  }

  function beginEdit(activity: Activity) {
    setEditingId(activity.id);
    setEditSubject(activity.subject);
    setEditBody(activity.body ?? "");
    setError("");
    setNotice("");
  }

  async function saveEdit(activity: Activity, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editSubject.trim() || !canUpdate(activity) || updatingId) return;
    setUpdatingId(activity.id);
    setError("");
    setNotice("");
    try {
      await api<{ data: Activity }>("/activities/" + activity.id, {
        method: "PATCH",
        body: JSON.stringify({
          expectedVersion: activity.version,
          subject: editSubject.trim(),
          body: editBody.trim() || null,
        }),
      });
      setEditingId("");
      await load();
      setNotice("Activity updated.");
    } catch (value) {
      if (value instanceof ApiError && value.code === "ACTIVITY_VERSION_CONFLICT") {
        setEditingId("");
        await load();
        setNotice("Another user changed this activity first. The latest version has been reloaded.");
      } else {
        setError(value instanceof Error ? value.message : "The activity could not be updated.");
      }
    } finally {
      setUpdatingId("");
    }
  }

  const pageCount = Math.max(1, Math.ceil(meta.total / meta.pageSize));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="font-semibold text-slate-900">Activity timeline</h2>
          <p className="mt-1 text-xs text-slate-500">Tasks, calls, emails, meetings and notes for this record.</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-500">
          Filter
          <select
            aria-label="Filter activities by type"
            value={kindFilter}
            onChange={(event) => { setPage(1); setKindFilter(event.target.value); }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="all">All activity</option>
            {activityKinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
      </div>

      <div className="space-y-4 p-5">
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}

        {canCreate ? (
          <form onSubmit={addActivity} className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
              <label className="text-xs font-medium text-slate-600">
                Activity type
                <select value={kind} onChange={(event) => setKind(event.target.value as ActivityKind)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                  {activityKinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-600">
                Subject
                <input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={200} required className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" placeholder="What happened or needs to happen?" />
              </label>
            </div>
            <label className="text-xs font-medium text-slate-600">
              Notes
              <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={10000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" placeholder="Add useful context (optional)" />
            </label>
            {kind === "task" && (
              <label className="text-xs font-medium text-slate-600 sm:max-w-xs">
                Due date
                <input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
              </label>
            )}
            <div className="flex justify-end">
              <button disabled={saving || !subject.trim()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                {saving ? "Adding…" : "Add activity"}
              </button>
            </div>
          </form>
        ) : (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">You can view this timeline. Creating an activity requires record-owner or manager permissions.</p>
        )}

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-400">Loading activities…</p>
        ) : activities.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">No activities match this view yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {activities.map((activity) => (
              <article key={activity.id} className="py-4 first:pt-1 last:pb-1">
                {editingId === activity.id ? (
                  <form onSubmit={(event) => void saveEdit(activity, event)} className="space-y-2">
                    <label className="block text-xs font-medium text-slate-600">
                      Subject
                      <input value={editSubject} onChange={(event) => setEditSubject(event.target.value)} maxLength={200} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                    </label>
                    <label className="block text-xs font-medium text-slate-600">
                      Notes
                      <textarea value={editBody} onChange={(event) => setEditBody(event.target.value)} maxLength={10000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                    </label>
                    <div className="flex gap-2">
                      <button disabled={updatingId === activity.id} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">Save changes</button>
                      <button type="button" onClick={() => setEditingId("")} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600">Cancel</button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold capitalize text-indigo-700">{activity.kind}</span>
                          {activity.isCompleted && <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">Completed</span>}
                        </div>
                        <h3 className={"mt-2 font-medium text-slate-900 " + (activity.isCompleted ? "line-through text-slate-500" : "")}>{activity.subject}</h3>
                        {activity.body && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{activity.body}</p>}
                        <p className="mt-2 text-xs text-slate-400">
                          {displayDate(activity.createdAt)} · Owner: {activity.owner.name} · Logged by: {activity.createdBy.name}
                          {activity.dueAt ? " · Due: " + displayDate(activity.dueAt) : ""}
                        </p>
                      </div>
                      {canUpdate(activity) && (
                        <div className="flex shrink-0 gap-2">
                          {activity.kind === "task" && (
                            <button type="button" disabled={updatingId === activity.id} onClick={() => void toggleTask(activity)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60">
                              {activity.isCompleted ? "Reopen" : "Complete"}
                            </button>
                          )}
                          <button type="button" onClick={() => beginEdit(activity)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">Edit</button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        )}

        {!loading && meta.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <p className="text-xs text-slate-500">{meta.total} activities · Page {meta.page} of {pageCount}</p>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 disabled:opacity-40">Previous</button>
              <button type="button" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 disabled:opacity-40">Next</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

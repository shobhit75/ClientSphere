"use client";

import { useCallback, useEffect, useState, type DragEvent } from "react";
import { api, ApiError } from "../../lib/api";

type Session = {
  user: { id: string; fullName: string; email: string };
  organization: { id: string; name: string };
  role: string;
};
type Pipeline = {
  id: string; name: string; isDefault: boolean; isActive: boolean;
  stageCount: number; opportunityCount: number;
};
type Stage = {
  id: string; name: string; position: number; probability: number;
  isClosedWon: boolean; isClosedLost: boolean; isActive: boolean;
};
type PipelineDetail = Pipeline & { stages: Stage[] };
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
  version: number; createdAt: string; updatedAt: string;
};
type OpportunityPage = {
  data: Opportunity[];
  meta: { page: number; pageSize: number; total: number };
};

const managerRoles = ["crm_admin", "sales_manager"];

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency", currency, maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return amount.toLocaleString() + " " + currency;
  }
}

function dateLabel(value: string | null): string {
  if (!value) return "No close date";
  const parsed = new Date(value.slice(0, 10) + "T00:00:00");
  return Number.isNaN(parsed.getTime())
    ? "No close date"
    : "Closes " + parsed.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function canMoveTo(opportunity: Opportunity, target: Stage, isManager: boolean): boolean {
  if (!target.isActive || target.id === opportunity.stage.id) return false;
  const isClosed = opportunity.stage.isClosedWon || opportunity.stage.isClosedLost;
  if (!isClosed) return true;
  return isManager && !target.isClosedWon && !target.isClosedLost;
}

export default function OpportunityBoardPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [stages, setStages] = useState<Stage[]>([]);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [meta, setMeta] = useState<OpportunityPage["meta"] | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [movingId, setMovingId] = useState("");
  const [draggedId, setDraggedId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadBoard = useCallback(async () => {
    if (!pipelineId) return;
    setLoading(true);
    setError("");
    try {
      const [pipelineResult, opportunityResult] = await Promise.all([
        api<{ data: PipelineDetail }>("/pipelines/" + pipelineId),
        api<OpportunityPage>("/opportunities?pipelineId=" + encodeURIComponent(pipelineId) + "&page=1&pageSize=100"),
      ]);
      setStages(pipelineResult.data.stages);
      setOpportunities(opportunityResult.data);
      setMeta(opportunityResult.meta);
      setPage(1);
    } catch (value) {
      setError(value instanceof Error ? value.message : "The pipeline could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [pipelineId]);

  useEffect(() => {
    let active = true;
    api<Session>("/auth/me")
      .then((value) => { if (active) { setSession(value); setAuthenticated(true); } })
      .catch(() => { if (active) setAuthenticated(false); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    api<{ data: Pipeline[] }>("/pipelines")
      .then((result) => {
        if (!active) return;
        const activePipelines = result.data.filter((pipeline) => pipeline.isActive);
        setPipelines(activePipelines);
        setPipelineId((current) => current || activePipelines.find((pipeline) => pipeline.isDefault)?.id || activePipelines[0]?.id || "");
      })
      .catch((value: Error) => { if (active) setError(value.message); });
    return () => { active = false; };
  }, [authenticated]);

  useEffect(() => {
    if (pipelineId) void loadBoard();
  }, [pipelineId, loadBoard]);

  async function loadMore() {
    if (!pipelineId || !meta || opportunities.length >= meta.total) return;
    const nextPage = page + 1;
    setError("");
    try {
      const result = await api<OpportunityPage>(
        "/opportunities?pipelineId=" + encodeURIComponent(pipelineId) + "&page=" + nextPage + "&pageSize=100",
      );
      setOpportunities((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...result.data.filter((item) => !seen.has(item.id))];
      });
      setMeta(result.meta);
      setPage(nextPage);
    } catch (value) {
      setError(value instanceof Error ? value.message : "More opportunities could not be loaded.");
    }
  }

  async function moveOpportunity(opportunity: Opportunity, targetStageId: string) {
    if (!targetStageId || targetStageId === opportunity.stage.id || movingId) return;
    const isManager = Boolean(session && managerRoles.includes(session.role));
    const target = stages.find((stage) => stage.id === targetStageId);
    if (!target || !canMoveTo(opportunity, target, isManager)) return;
    if (!isManager && opportunity.owner.id !== session?.user.id) return;

    setMovingId(opportunity.id);
    setError("");
    setNotice("");
    try {
      await api("/opportunities/" + opportunity.id, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: opportunity.version, stageId: targetStageId }),
      });
      setNotice("Stage updated. The board now reflects the saved opportunity version.");
      await loadBoard();
    } catch (value) {
      if (value instanceof ApiError && value.code === "OPPORTUNITY_VERSION_CONFLICT") {
        await loadBoard();
        setNotice("This opportunity changed in another session. The board was refreshed; review the latest stage before making another move.");
      } else {
        setError(value instanceof Error ? value.message : "The opportunity could not be moved.");
      }
    } finally {
      setMovingId("");
      setDraggedId("");
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>, stage: Stage) {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/opportunity-id");
    const opportunity = opportunities.find((item) => item.id === id);
    if (opportunity) void moveOpportunity(opportunity, stage.id);
    setDraggedId("");
  }

  async function signOut() {
    try { await api<void>("/auth/logout", { method: "POST" }); }
    finally { window.location.href = "/"; }
  }

  if (loading && !session) {
    return <main className="grid min-h-screen place-items-center text-sm text-slate-500">Loading your workspace…</main>;
  }

  if (!authenticated || !session) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</p>
          <h1 className="mt-3 text-2xl font-semibold text-slate-900">Sign in to view opportunities</h1>
          <p className="mt-2 text-sm text-slate-500">Your opportunity board uses your organization session and permissions.</p>
          <a href="/" className="mt-6 inline-flex rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">Go to sign in</a>
        </section>
      </main>
    );
  }

  if (!managerRoles.includes(session.role) && session.role !== "sales_rep") {
    return (
      <main className="mx-auto max-w-3xl p-8">
        <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Your organization role does not include opportunity access.</p>
        <a href="/" className="mt-4 inline-block text-sm font-semibold text-indigo-700">Return to workspace</a>
      </main>
    );
  }

  const isManager = managerRoles.includes(session.role);
  const canLoadMore = Boolean(meta && opportunities.length < meta.total);

  return (
    <main className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-600">ClientSphere</p>
            <p className="text-sm text-slate-500">{session.organization.name}</p>
          </div>
          <div className="flex items-center gap-4">
            <a href="/" className="text-sm font-medium text-slate-600 hover:text-indigo-700">CRM workspace</a>
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold">{session.user.fullName}</p>
              <p className="text-xs capitalize text-slate-500">{session.role.replaceAll("_", " ")}</p>
            </div>
            <button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Sign out</button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">Sales pipeline</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">Opportunity board</h1>
            <p className="mt-2 text-sm text-slate-500">Move deals through stages. Every move is checked against the latest saved version.</p>
          </div>
          <label className="min-w-56 text-sm font-medium text-slate-700">
            Pipeline
            <select value={pipelineId} onChange={(event) => { setNotice(""); setPipelineId(event.target.value); }} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
              {pipelines.map((pipeline) => <option key={pipeline.id} value={pipeline.id}>{pipeline.name}{pipeline.isDefault ? " · Default" : ""}</option>)}
            </select>
          </label>
        </div>

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">{notice}</p>}

        {!pipelineId && !loading ? (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <h2 className="font-semibold text-slate-800">No active pipeline yet</h2>
            <p className="mt-2 text-sm text-slate-500">A CRM administrator or sales manager must create and activate a pipeline before opportunities can be organized.</p>
          </section>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
              <p>{meta ? opportunities.length + " of " + meta.total + " visible opportunities" : "Loading opportunities…"}</p>
              <p>Drag a card to another column, or use its stage selector.</p>
            </div>
            {loading ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Loading pipeline stages and opportunities…</div>
            ) : (
              <div className="grid grid-flow-col auto-cols-[minmax(260px,1fr)] gap-4 overflow-x-auto pb-4">
                {stages.map((stage) => {
                  const items = opportunities.filter((item) => item.stage.id === stage.id);
                  const total = items.reduce((sum, item) => sum + item.amount, 0);
                  const currencies = Array.from(new Set(items.map((item) => item.currency)));
                  return (
                    <section
                      key={stage.id}
                      onDragOver={(event) => { if (stage.isActive) event.preventDefault(); }}
                      onDrop={(event) => handleDrop(event, stage)}
                      className={"min-h-[420px] rounded-2xl border p-3 " + (draggedId && stage.isActive ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200 bg-slate-100/70")}
                    >
                      <div className="mb-3 flex items-start justify-between gap-2 px-1">
                        <div>
                          <h2 className="font-semibold text-slate-800">{stage.name}</h2>
                          <p className="mt-1 text-xs text-slate-500">{items.length} {items.length === 1 ? "opportunity" : "opportunities"} · {stage.probability}% probability</p>
                        </div>
                        <span className={"rounded-full px-2 py-1 text-[10px] font-semibold " + (stage.isClosedWon ? "bg-emerald-100 text-emerald-800" : stage.isClosedLost ? "bg-rose-100 text-rose-800" : stage.isActive ? "bg-white text-slate-500" : "bg-slate-200 text-slate-500")}>
                          {stage.isClosedWon ? "WON" : stage.isClosedLost ? "LOST" : stage.isActive ? "OPEN" : "INACTIVE"}
                        </span>
                      </div>
                      {items.length > 0 && (
                        <p className="mb-3 px-1 text-xs font-semibold text-slate-500">
                          {currencies.length === 1 ? money(total, currencies[0]) : "Mixed currencies"}
                        </p>
                      )}
                      <div className="space-y-3">
                        {items.map((opportunity) => {
                          const isClosed = opportunity.stage.isClosedWon || opportunity.stage.isClosedLost;
                          return (
                            <article
                              key={opportunity.id}
                              draggable={!movingId && (isManager || opportunity.owner.id === session.user.id)}
                              onDragStart={(event) => {
                                setDraggedId(opportunity.id);
                                event.dataTransfer.setData("text/opportunity-id", opportunity.id);
                                event.dataTransfer.effectAllowed = "move";
                              }}
                              onDragEnd={() => setDraggedId("")}
                              className={"rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition " + (draggedId === opportunity.id ? "opacity-50" : "hover:border-indigo-200")}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <a href={"/opportunities/" + opportunity.id} className="font-semibold leading-snug text-slate-900 hover:text-indigo-700">{opportunity.name}</a>
                                <span className="shrink-0 text-[10px] font-medium text-slate-400">v{opportunity.version}</span>
                              </div>
                              <p className="mt-2 text-lg font-semibold text-slate-800">{money(opportunity.amount, opportunity.currency)}</p>
                              <p className="mt-1 truncate text-xs text-slate-500">{opportunity.company?.name || "No company linked"}</p>
                              <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500">
                                <p>Owner: <span className="font-medium text-slate-700">{opportunity.owner.name}</span></p>
                                <p>{dateLabel(opportunity.expectedCloseDate)}</p>
                              </div>
                              <label className="mt-3 block text-xs font-medium text-slate-600">
                                Move to stage
                                <select
                                  aria-label={"Move " + opportunity.name + " to stage"}
                                  value={opportunity.stage.id}
                                  disabled={Boolean(movingId) || (!isManager && opportunity.owner.id !== session.user.id)}
                                  onChange={(event) => void moveOpportunity(opportunity, event.target.value)}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs disabled:bg-slate-100"
                                >
                                  <option value={opportunity.stage.id}>{opportunity.stage.name}</option>
                                  {stages.filter((target) => canMoveTo(opportunity, target, isManager)).map((target) => (
                                    <option key={target.id} value={target.id}>{target.name}</option>
                                  ))}
                                </select>
                              </label>
                              {!isManager && opportunity.owner.id !== session.user.id && <p className="mt-2 text-[11px] text-slate-400">Open the record to edit if you are a team editor.</p>}
                              {isClosed && <p className="mt-2 text-[11px] text-slate-400">{isManager ? "Reopen through an open stage." : "Closed opportunity. Ask a manager to reopen it."}</p>}
                            </article>
                          );
                        })}
                        {items.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white/60 px-3 py-6 text-center text-xs text-slate-400">Drop an opportunity here</p>}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
            {canLoadMore && !loading && (
              <div className="flex justify-center">
                <button onClick={() => void loadMore()} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  Load next 100 opportunities
                </button>
              </div>
            )}
          </>
        )}

        <p className="text-xs text-slate-400">Stage moves use optimistic concurrency. A stale update is not replayed: the board reloads the server version so you can review it before acting again.</p>
      </div>
    </main>
  );
}

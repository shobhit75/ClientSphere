export type Recurrence = "none" | "daily" | "weekly" | "monthly" | "yearly";

const DAY_MS = 86_400_000;

function addMonthsClamped(anchor: Date, months: number): Date {
  const result = new Date(anchor.getTime());
  const day = anchor.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function occurrence(anchor: Date, recurrence: Exclude<Recurrence, "none">, step: number): Date {
  switch (recurrence) {
    case "daily": return new Date(anchor.getTime() + step * DAY_MS);
    case "weekly": return new Date(anchor.getTime() + step * 7 * DAY_MS);
    case "monthly": return addMonthsClamped(anchor, step);
    case "yearly": return addMonthsClamped(anchor, step * 12);
  }
}

/**
 * First occurrence strictly after `after`, counted from the original anchor so month-end
 * schedules do not drift. Missed occurrences (for example after downtime) are skipped,
 * so a recovered scheduler sends one mail, not a burst of catch-up mails.
 * Returns null for one-off schedules or when the next time is past `endsAt`.
 */
export function nextOccurrence(anchor: Date, recurrence: Recurrence, after: Date, endsAt?: Date | null): Date | null {
  if (recurrence === "none") return null;
  let step = 1;
  let candidate = occurrence(anchor, recurrence, step);
  // Jump close to the target to avoid long loops on old daily schedules.
  if (recurrence === "daily" || recurrence === "weekly") {
    const unit = recurrence === "daily" ? DAY_MS : 7 * DAY_MS;
    step = Math.max(1, Math.floor((after.getTime() - anchor.getTime()) / unit));
    candidate = occurrence(anchor, recurrence, step);
  }
  while (candidate.getTime() <= after.getTime()) {
    step += 1;
    candidate = occurrence(anchor, recurrence, step);
    if (step > 100_000) return null;
  }
  if (endsAt && candidate.getTime() > endsAt.getTime()) return null;
  return candidate;
}

/** Exponential backoff: 2, 4, 8, 16 minutes ... capped at 60. */
export function retryDelayMs(attempt: number): number {
  return Math.min(60, 2 ** attempt) * 60_000;
}

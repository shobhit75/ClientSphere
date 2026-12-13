import "dotenv/config";
import { z } from "zod";
import { parseMailKey } from "../mail/crypto";
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  // Mail Automation. The key and cron token are injected at runtime (secret store / deployment
  // environment) and never committed. Without a key the feature reports "not configured".
  MAIL_ENCRYPTION_KEY: z.string().optional().refine((value) => {
    if (!value) return true;
    try { return parseMailKey(value).length === 32; } catch { return false; }
  }, "must be 32 bytes as 64 hex characters or base64"),
  MAIL_CRON_TOKEN: z.string().min(32).optional(),
  MAIL_SCHEDULER_ENABLED: z.enum(["true", "false"]).optional(),
  MAIL_SCHEDULER_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(30),
  MAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error("Invalid API environment: " + parsed.error.issues.map((issue) => issue.path.join(".") + " " + issue.message).join("; "));
}
export const env = {
  ...parsed.data,
  // The in-process scheduler runs by default, except under tests where it is started explicitly.
  mailSchedulerEnabled: (parsed.data.MAIL_SCHEDULER_ENABLED ?? (parsed.data.NODE_ENV === "test" ? "false" : "true")) === "true",
};

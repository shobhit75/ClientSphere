// Imported first so the mail settings exist before the app parses its environment.
import { randomBytes } from "node:crypto";
process.env.MAIL_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.MAIL_CRON_TOKEN = "cron-token-for-tests-at-least-32-chars!";
process.env.MAIL_MAX_ATTEMPTS = "2";

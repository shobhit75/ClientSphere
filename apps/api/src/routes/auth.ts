import { randomUUID } from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env";
import { pool } from "../db/pool";
import { readSessionToken, requireAuth } from "../middleware/auth";

export const authRouter = Router();
const loginSchema = z.object({
  email: z.string().email().max(255).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(1).max(200),
  organizationId: z.string().uuid().optional(),
});
const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/v1",
  maxAge: 8 * 60 * 60 * 1000,
};

authRouter.post("/login", async (request, response, next) => {
  try {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Enter a valid email and password." } });
      return;
    }
    const account = await pool.query(
      "SELECT id, email, full_name, password_hash FROM users WHERE email = $1 AND is_active = TRUE",
      [parsed.data.email]
    );
    if (!account.rowCount || !(await bcrypt.compare(parsed.data.password, account.rows[0].password_hash))) {
      response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
      return;
    }
    const memberships = await pool.query(
      "SELECT m.organization_id, m.role, o.name AS organization_name FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.user_id = $1 AND m.is_active = TRUE ORDER BY m.created_at",
      [account.rows[0].id]
    );
    const selected = memberships.rows.find((item) => item.organization_id === parsed.data.organizationId) ??
      (parsed.data.organizationId ? undefined : memberships.rows[0]);
    if (!selected) {
      response.status(403).json({ error: { code: "NO_ORGANIZATION_ACCESS", message: "This account has no active access to the selected organization." } });
      return;
    }

    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + cookieOptions.maxAge);
    await pool.query(
      "INSERT INTO user_sessions(id, user_id, organization_id, expires_at) VALUES ($1, $2, $3, $4)",
      [sessionId, account.rows[0].id, selected.organization_id, expiresAt]
    );
    const token = jwt.sign(
      { orgId: selected.organization_id, role: selected.role, sid: sessionId },
      env.JWT_SECRET,
      { subject: account.rows[0].id, expiresIn: "8h", issuer: "clientsphere-api", audience: "clientsphere-web" }
    );
    response.cookie("clientsphere_session", token, cookieOptions);
    response.json({
      user: { id: account.rows[0].id, email: account.rows[0].email, fullName: account.rows[0].full_name },
      organization: { id: selected.organization_id, name: selected.organization_name },
      role: selected.role,
    });
  } catch (error) { next(error); }
});

authRouter.post("/logout", async (request, response, next) => {
  try {
    const token = readSessionToken(request);
    if (token) {
      try {
        const claims = jwt.verify(token, env.JWT_SECRET, {
          issuer: "clientsphere-api",
          audience: "clientsphere-web",
        }) as jwt.JwtPayload;
        if (typeof claims.sid === "string") {
          await pool.query("UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [claims.sid]);
        }
      } catch {
        // Logout still clears an expired or malformed browser cookie.
      }
    }
    response.clearCookie("clientsphere_session", { ...cookieOptions, maxAge: undefined });
    response.status(204).end();
  } catch (error) { next(error); }
});

authRouter.get("/me", requireAuth, async (request, response, next) => {
  try {
    const result = await pool.query(
      "SELECT u.id, u.email, u.full_name, o.id AS organization_id, o.name AS organization_name, m.role FROM users u JOIN organization_memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.organization_id WHERE u.id = $1 AND o.id = $2",
      [request.auth!.userId, request.auth!.organizationId]
    );
    if (!result.rowCount) {
      response.status(401).json({ error: { code: "SESSION_USER_MISSING", message: "Sign in again to continue." } });
      return;
    }
    const row = result.rows[0];
    response.json({
      user: { id: row.id, email: row.email, fullName: row.full_name },
      organization: { id: row.organization_id, name: row.organization_name },
      role: row.role,
    });
  } catch (error) { next(error); }
});

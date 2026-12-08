import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { pool } from "../db/pool";

export type AuthRole = "crm_admin" | "sales_manager" | "sales_rep" | "marketing" | "support";
export interface AuthContext { userId: string; organizationId: string; sessionId: string; role: AuthRole; }

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  const entry = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined;
}

export function readSessionToken(request: Request): string | undefined {
  const bearer = request.headers.authorization?.startsWith("Bearer ")
    ? request.headers.authorization.slice(7)
    : undefined;
  return bearer || readCookie(request, "clientsphere_session");
}

export async function requireAuth(request: Request, response: Response, next: NextFunction): Promise<void> {
  const token = readSessionToken(request);
  if (!token) {
    response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    return;
  }

  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, env.JWT_SECRET, {
      issuer: "clientsphere-api",
      audience: "clientsphere-web",
    }) as jwt.JwtPayload;
  } catch {
    response.status(401).json({ error: { code: "INVALID_SESSION", message: "Your session is invalid or has expired." } });
    return;
  }

  const userId = claims.sub;
  const organizationId = claims.orgId;
  const sessionId = claims.sid;
  if (typeof userId !== "string" || typeof organizationId !== "string" || typeof sessionId !== "string") {
    response.status(401).json({ error: { code: "INVALID_SESSION", message: "Your session is invalid. Sign in again." } });
    return;
  }

  try {
    // Session revocation, expiry, membership and active-user state are checked on each protected request.
    const membership = await pool.query(
      "SELECT m.role FROM user_sessions s JOIN organization_memberships m ON m.organization_id = s.organization_id AND m.user_id = s.user_id JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.user_id = $2 AND s.organization_id = $3 AND s.revoked_at IS NULL AND s.expires_at > now() AND m.is_active = TRUE AND u.is_active = TRUE",
      [sessionId, userId, organizationId]
    );
    if (!membership.rowCount) {
      response.status(401).json({ error: { code: "SESSION_REVOKED", message: "Your session is no longer active. Sign in again." } });
      return;
    }
    request.auth = {
      userId,
      organizationId,
      sessionId,
      role: membership.rows[0].role as AuthRole,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRoles(...roles: AuthRole[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.auth || !roles.includes(request.auth.role)) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." } });
      return;
    }
    next();
  };
}

export function canEditLead(auth: AuthContext, ownerUserId: string): boolean {
  return auth.role === "crm_admin" || auth.role === "sales_manager" ||
    (auth.role === "sales_rep" && auth.userId === ownerUserId);
}

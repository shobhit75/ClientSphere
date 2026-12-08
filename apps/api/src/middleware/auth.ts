import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { pool } from "../db/pool";

export type AuthRole = "crm_admin" | "sales_manager" | "sales_rep" | "marketing" | "support";
export interface AuthContext { userId: string; organizationId: string; role: AuthRole; }

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  const entry = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined;
}

export async function requireAuth(request: Request, response: Response, next: NextFunction): Promise<void> {
  const bearer = request.headers.authorization?.startsWith("Bearer ") ? request.headers.authorization.slice(7) : undefined;
  const token = bearer || readCookie(request, "clientsphere_session");
  if (!token) {
    response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    return;
  }
  try {
    const claims = jwt.verify(token, env.JWT_SECRET, { issuer: "clientsphere-api", audience: "clientsphere-web" }) as jwt.JwtPayload;
    const userId = claims.sub;
    const organizationId = claims.orgId;
    if (typeof userId !== "string" || typeof organizationId !== "string") {
      response.status(401).json({ error: { code: "INVALID_SESSION", message: "Your session is invalid. Sign in again." } });
      return;
    }
    const membership = await pool.query(
      "SELECT m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = $1 AND m.user_id = $2 AND m.is_active = TRUE AND u.is_active = TRUE",
      [organizationId, userId]
    );
    if (!membership.rowCount) {
      response.status(403).json({ error: { code: "MEMBERSHIP_REVOKED", message: "Your organization access is no longer active." } });
      return;
    }
    request.auth = { userId, organizationId, role: membership.rows[0].role as AuthRole };
    next();
  } catch {
    response.status(401).json({ error: { code: "INVALID_SESSION", message: "Your session is invalid or has expired." } });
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

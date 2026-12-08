import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles } from "../middleware/auth";

export const companiesRouter = Router();
companiesRouter.use(requireAuth);

const companyInput = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().trim().url().max(255).optional().nullable(),
  industry: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
});
const companyPatch = companyInput.partial();

companiesRouter.get("/", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const search = String(request.query.search ?? "").trim().slice(0, 120);
    const values: unknown[] = [request.auth!.organizationId];
    let filter = "";
    if (search) {
      values.push("%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%");
      filter = " AND (c.name ILIKE $2 ESCAPE '\\\\' OR COALESCE(c.industry, '') ILIKE $2 ESCAPE '\\\\')";
    }
    const count = await pool.query("SELECT count(*)::int AS total FROM companies c WHERE c.organization_id = $1" + filter, values);
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      "SELECT c.id, c.name, c.website, c.industry, c.phone, c.created_at, c.updated_at, (SELECT count(*)::int FROM contact_companies cc WHERE cc.organization_id = c.organization_id AND cc.company_id = c.id) AS contact_count FROM companies c WHERE c.organization_id = $1" + filter + " ORDER BY c.name ASC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values
    );
    response.json({
      data: rows.rows.map((row) => ({
        id: row.id, name: row.name, website: row.website, industry: row.industry,
        phone: row.phone, contactCount: row.contact_count, createdAt: row.created_at, updatedAt: row.updated_at,
      })),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

companiesRouter.get("/:companyId", async (request, response, next) => {
  try {
    const result = await pool.query(
      "SELECT c.id, c.name, c.website, c.industry, c.phone, c.created_at, c.updated_at, COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'firstName', p.first_name, 'lastName', p.last_name, 'email', p.email, 'relationshipTitle', cc.relationship_title, 'isPrimary', cc.is_primary)) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS contacts FROM companies c LEFT JOIN contact_companies cc ON cc.company_id = c.id AND cc.organization_id = c.organization_id LEFT JOIN contacts p ON p.id = cc.contact_id AND p.organization_id = cc.organization_id WHERE c.id = $1 AND c.organization_id = $2 GROUP BY c.id",
      [request.params.companyId, request.auth!.organizationId]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "Company was not found." } });
      return;
    }
    const row = result.rows[0];
    response.json({ data: {
      id: row.id, name: row.name, website: row.website, industry: row.industry,
      phone: row.phone, contacts: row.contacts, createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) { next(error); }
});

companiesRouter.post("/", requireRoles("crm_admin", "sales_manager", "marketing"), async (request, response, next) => {
  const parsed = companyInput.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the company fields and try again.", details: parsed.error.flatten().fieldErrors } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = parsed.data;
    const created = await client.query(
      "INSERT INTO companies(organization_id, name, website, industry, phone) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, website, industry, phone, created_at, updated_at",
      [request.auth!.organizationId, value.name, value.website ?? null, value.industry ?? null, value.phone ?? null]
    );
    const row = created.rows[0];
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'company',$3,'company.created',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, row.id, JSON.stringify({ name: row.name })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: { id: row.id, name: row.name, website: row.website, industry: row.industry, phone: row.phone, createdAt: row.created_at, updatedAt: row.updated_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

companiesRouter.patch("/:companyId", requireRoles("crm_admin", "sales_manager", "marketing"), async (request, response, next) => {
  const parsed = companyPatch.safeParse(request.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide at least one valid company field." } });
    return;
  }
  const value = parsed.data;
  try {
    const result = await pool.query(
      "UPDATE companies SET name = COALESCE($3,name), website = CASE WHEN $4 THEN $5 ELSE website END, industry = CASE WHEN $6 THEN $7 ELSE industry END, phone = CASE WHEN $8 THEN $9 ELSE phone END, updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING id, name, website, industry, phone, updated_at",
      [request.params.companyId, request.auth!.organizationId, value.name ?? null, value.website !== undefined, value.website ?? null, value.industry !== undefined, value.industry ?? null, value.phone !== undefined, value.phone ?? null]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "Company was not found." } });
      return;
    }
    await pool.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'company',$3,'company.updated',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, result.rows[0].id, JSON.stringify({ fields: Object.keys(value) })]
    );
    const row = result.rows[0];
    response.json({ data: { id: row.id, name: row.name, website: row.website, industry: row.industry, phone: row.phone, updatedAt: row.updated_at } });
  } catch (error) { next(error); }
});

companiesRouter.delete("/:companyId", requireRoles("crm_admin", "sales_manager"), async (request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id FROM companies WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.companyId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "Company was not found." } });
      return;
    }
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action) VALUES ($1,$2,'company',$3,'company.deleted')",
      [request.auth!.organizationId, request.auth!.userId, request.params.companyId]
    );
    await client.query("DELETE FROM companies WHERE id = $1 AND organization_id = $2", [request.params.companyId, request.auth!.organizationId]);
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

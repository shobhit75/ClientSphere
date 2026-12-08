import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { canEditLead, requireAuth, requireRoles } from "../middleware/auth";

export const contactsRouter = Router();
contactsRouter.use(requireAuth);

const contactFields = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  jobTitle: z.string().trim().max(120).optional().nullable(),
});
const contactInput = contactFields.extend({
  companyIds: z.array(z.string().uuid()).max(50).optional().default([]),
});
const contactPatch = contactFields.partial();
const relationshipInput = z.object({
  companyId: z.string().uuid(),
  relationshipTitle: z.string().trim().max(120).optional().nullable(),
  isPrimary: z.boolean().optional().default(false),
});

const contactSelect = `SELECT p.id, p.first_name, p.last_name, p.email, p.phone, p.job_title, p.owner_user_id, p.created_at, p.updated_at,
  COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'relationshipTitle', cc.relationship_title, 'isPrimary', cc.is_primary)) FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb) AS companies
  FROM contacts p
  LEFT JOIN contact_companies cc ON cc.contact_id = p.id AND cc.organization_id = p.organization_id
  LEFT JOIN companies c ON c.id = cc.company_id AND c.organization_id = cc.organization_id`;

contactsRouter.get("/", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const search = String(request.query.search ?? "").trim().slice(0, 120);
    const values: unknown[] = [request.auth!.organizationId];
    let filter = "";
    if (search) {
      values.push("%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%");
      filter = " AND (p.first_name ILIKE $2 OR p.last_name ILIKE $2 OR COALESCE(p.email, '') ILIKE $2)";
    }
    const count = await pool.query("SELECT count(*)::int AS total FROM contacts p WHERE p.organization_id = $1" + filter, values);
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      contactSelect + " WHERE p.organization_id = $1" + filter + " GROUP BY p.id ORDER BY p.last_name, p.first_name LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values
    );
    response.json({
      data: rows.rows.map((row) => ({
        id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
        phone: row.phone, jobTitle: row.job_title, ownerUserId: row.owner_user_id,
        companies: row.companies, createdAt: row.created_at, updatedAt: row.updated_at,
      })),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

contactsRouter.get("/:contactId", async (request, response, next) => {
  try {
    const result = await pool.query(
      contactSelect + " WHERE p.id = $1 AND p.organization_id = $2 GROUP BY p.id",
      [request.params.contactId, request.auth!.organizationId]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "CONTACT_NOT_FOUND", message: "Contact was not found." } });
      return;
    }
    const row = result.rows[0];
    response.json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      phone: row.phone, jobTitle: row.job_title, ownerUserId: row.owner_user_id,
      companies: row.companies, createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) { next(error); }
});

contactsRouter.post("/", requireRoles("crm_admin", "sales_manager", "sales_rep", "marketing", "support"), async (request, response, next) => {
  const parsed = contactInput.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the contact fields and company IDs.", details: parsed.error.flatten().fieldErrors } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = parsed.data;
    const companyIds = [...new Set(value.companyIds)];
    if (companyIds.length) {
      const allowedCompanies = await client.query(
        "SELECT id FROM companies WHERE organization_id = $1 AND id = ANY($2::uuid[])",
        [request.auth!.organizationId, companyIds]
      );
      if (allowedCompanies.rowCount !== companyIds.length) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "One or more selected companies were not found in this organization." } });
        return;
      }
    }

    const result = await client.query(
      "INSERT INTO contacts(organization_id, first_name, last_name, email, phone, job_title, owner_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, first_name, last_name, email, phone, job_title, owner_user_id, created_at",
      [request.auth!.organizationId, value.firstName, value.lastName, value.email ?? null, value.phone ?? null, value.jobTitle ?? null, request.auth!.userId]
    );
    const row = result.rows[0];

    for (let index = 0; index < companyIds.length; index += 1) {
      await client.query(
        "INSERT INTO contact_companies(organization_id, contact_id, company_id, is_primary) VALUES ($1,$2,$3,$4)",
        [request.auth!.organizationId, row.id, companyIds[index], index === 0]
      );
    }

    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'contact',$3,'contact.created',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, row.id, JSON.stringify({ firstName: row.first_name, lastName: row.last_name, companyIds })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      phone: row.phone, jobTitle: row.job_title, ownerUserId: row.owner_user_id,
      companyIds, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

contactsRouter.patch("/:contactId", async (request, response, next) => {
  const parsed = contactPatch.safeParse(request.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide at least one valid contact field." } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM contacts WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.contactId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "CONTACT_NOT_FOUND", message: "Contact was not found." } });
      return;
    }
    if (!canEditLead(request.auth!, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot edit this contact." } });
      return;
    }
    const value = parsed.data;
    const result = await client.query(
      "UPDATE contacts SET first_name = COALESCE($3,first_name), last_name = COALESCE($4,last_name), email = CASE WHEN $5 THEN $6 ELSE email END, phone = CASE WHEN $7 THEN $8 ELSE phone END, job_title = CASE WHEN $9 THEN $10 ELSE job_title END, updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING id, first_name, last_name, email, phone, job_title, owner_user_id, updated_at",
      [request.params.contactId, request.auth!.organizationId, value.firstName ?? null, value.lastName ?? null, value.email !== undefined, value.email ?? null, value.phone !== undefined, value.phone ?? null, value.jobTitle !== undefined, value.jobTitle ?? null]
    );
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'contact',$3,'contact.updated',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, result.rows[0].id, JSON.stringify({ fields: Object.keys(value) })]
    );
    await client.query("COMMIT");
    const row = result.rows[0];
    response.json({ data: { id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone, jobTitle: row.job_title, ownerUserId: row.owner_user_id, updatedAt: row.updated_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

contactsRouter.post("/:contactId/companies", async (request, response, next) => {
  const parsed = relationshipInput.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Choose a valid company relationship." } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const contact = await client.query(
      "SELECT id, owner_user_id FROM contacts WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.contactId, request.auth!.organizationId]
    );
    const company = await client.query(
      "SELECT id FROM companies WHERE id = $1 AND organization_id = $2",
      [parsed.data.companyId, request.auth!.organizationId]
    );
    if (!contact.rowCount || !company.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "RELATIONSHIP_RECORD_NOT_FOUND", message: "The contact or company was not found in this organization." } });
      return;
    }
    if (!canEditLead(request.auth!, contact.rows[0].owner_user_id) && !["marketing", "support"].includes(request.auth!.role)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot change this contact's company relationships." } });
      return;
    }
    const linked = await client.query(
      "INSERT INTO contact_companies(organization_id, contact_id, company_id, relationship_title, is_primary) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (organization_id, contact_id, company_id) DO UPDATE SET relationship_title = EXCLUDED.relationship_title, is_primary = EXCLUDED.is_primary RETURNING contact_id, company_id, relationship_title, is_primary",
      [request.auth!.organizationId, request.params.contactId, parsed.data.companyId, parsed.data.relationshipTitle ?? null, parsed.data.isPrimary]
    );
    if (parsed.data.isPrimary) {
      await client.query(
        "UPDATE contact_companies SET is_primary = FALSE WHERE organization_id = $1 AND contact_id = $2 AND company_id <> $3",
        [request.auth!.organizationId, request.params.contactId, parsed.data.companyId]
      );
    }
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'contact',$3,'contact.company_linked',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, request.params.contactId, JSON.stringify({ companyId: parsed.data.companyId })]
    );
    await client.query("COMMIT");
    const row = linked.rows[0];
    response.status(200).json({ data: { contactId: row.contact_id, companyId: row.company_id, relationshipTitle: row.relationship_title, isPrimary: row.is_primary } });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

contactsRouter.delete("/:contactId/companies/:companyId", async (request, response, next) => {
  try {
    const contact = await pool.query(
      "SELECT owner_user_id FROM contacts WHERE id = $1 AND organization_id = $2",
      [request.params.contactId, request.auth!.organizationId]
    );
    if (!contact.rowCount) {
      response.status(404).json({ error: { code: "CONTACT_NOT_FOUND", message: "Contact was not found." } });
      return;
    }
    if (!canEditLead(request.auth!, contact.rows[0].owner_user_id) && !["marketing", "support"].includes(request.auth!.role)) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot change this contact's company relationships." } });
      return;
    }
    const result = await pool.query(
      "DELETE FROM contact_companies WHERE organization_id = $1 AND contact_id = $2 AND company_id = $3 RETURNING contact_id",
      [request.auth!.organizationId, request.params.contactId, request.params.companyId]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "RELATIONSHIP_NOT_FOUND", message: "The relationship was not found." } });
      return;
    }
    await pool.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'contact',$3,'contact.company_unlinked',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, request.params.contactId, JSON.stringify({ companyId: request.params.companyId })]
    );
    response.status(204).end();
  } catch (error) { next(error); }
});

contactsRouter.delete("/:contactId", async (request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM contacts WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.contactId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "CONTACT_NOT_FOUND", message: "Contact was not found." } });
      return;
    }
    if (!canEditLead(request.auth!, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot delete this contact." } });
      return;
    }
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action) VALUES ($1,$2,'contact',$3,'contact.deleted')",
      [request.auth!.organizationId, request.auth!.userId, request.params.contactId]
    );
    await client.query("DELETE FROM contacts WHERE id = $1 AND organization_id = $2", [request.params.contactId, request.auth!.organizationId]);
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

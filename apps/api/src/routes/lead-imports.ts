import { createHash } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles, type AuthContext } from "../middleware/auth";
import { CsvParseError, parseCsv } from "../services/csv";
import { enqueueAutomationEvent } from "../services/automations";

export const leadImportsRouter = Router();
leadImportsRouter.use(
  requireAuth,
  requireRoles("crm_admin", "sales_manager", "sales_rep", "marketing"),
);

const index = z.number().int().min(0).max(49);
const mappingSchema = z.object({
  firstName: index,
  lastName: index,
  email: index.optional(),
  companyName: index.optional(),
  jobTitle: index.optional(),
  source: index.optional(),
}).strict();

const previewSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  csvText: z.string().min(1),
  idempotencyKey: z.string().uuid(),
  mapping: mappingSchema,
}).strict();

type Mapping = z.infer<typeof mappingSchema>;
type LeadValues = {
  firstName: string;
  lastName: string;
  email: string | null;
  normalizedEmail: string | null;
  companyName: string | null;
  jobTitle: string | null;
  source: string;
};
type Candidate = {
  type: "existing" | "row";
  leadId?: string;
  rowNumber?: number;
  firstName?: string;
  lastName?: string;
  email?: string;
};

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

function stableMapping(value: Mapping): Mapping {
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  ) as Mapping;
}

function valueAt(row: string[], column: number | undefined): string {
  return column === undefined ? "" : (row[column] ?? "").trim();
}

function validateLeadRow(row: string[], mapping: Mapping): {
  data: LeadValues;
  errors: string[];
} {
  const firstName = valueAt(row, mapping.firstName);
  const lastName = valueAt(row, mapping.lastName);
  const emailValue = valueAt(row, mapping.email);
  const companyName = valueAt(row, mapping.companyName);
  const jobTitle = valueAt(row, mapping.jobTitle);
  const sourceValue = valueAt(row, mapping.source);
  const errors: string[] = [];

  if (!firstName) errors.push("First name is required.");
  else if (firstName.length > 100) errors.push("First name must be 100 characters or fewer.");
  if (!lastName) errors.push("Last name is required.");
  else if (lastName.length > 100) errors.push("Last name must be 100 characters or fewer.");

  let email: string | null = emailValue || null;
  let normalizedEmail: string | null = email?.toLowerCase() ?? null;
  if (email && !z.string().email().max(255).safeParse(email).success) {
    errors.push("Email must be a valid address of 255 characters or fewer.");
    email = null;
    normalizedEmail = null;
  }
  if (companyName.length > 200) errors.push("Company name must be 200 characters or fewer.");
  if (jobTitle.length > 120) errors.push("Job title must be 120 characters or fewer.");
  const source = sourceValue || "csv_import";
  if (source.length > 80) errors.push("Source must be 80 characters or fewer.");

  return {
    data: {
      firstName,
      lastName,
      email,
      normalizedEmail,
      companyName: companyName || null,
      jobTitle: jobTitle || null,
      source: source.length > 80 ? "csv_import" : source,
    },
    errors,
  };
}

function rowDto(row: Record<string, any>) {
  return {
    id: row.id,
    rowNumber: row.row_number,
    data: row.mapped_data,
    status: row.status,
    errors: row.errors,
    duplicateCandidates: row.duplicate_candidates,
    importedLeadId: row.imported_lead_id,
  };
}

function jobDto(row: Record<string, any>) {
  return {
    id: row.id,
    fileName: row.file_name,
    status: row.status,
    totalRows: row.total_rows,
    validRows: row.valid_rows,
    invalidRows: row.invalid_rows,
    duplicateRows: row.duplicate_rows,
    importedRows: row.imported_rows,
    skippedRows: row.skipped_rows,
    createdAt: row.created_at,
    committedAt: row.committed_at,
    result: row.result,
    rowsPurgedAt: row.rows_purged_at ?? null,
    retentionExpired: Boolean(row.retention_expired || row.rows_purged_at),
  };
}

function isUuid(value: string | string[] | undefined): value is string {
  return typeof value === "string" && z.string().uuid().safeParse(value).success;
}

function isImportManager(auth: AuthContext): boolean {
  return auth.role === "crm_admin" || auth.role === "sales_manager";
}

function canManageImport(auth: AuthContext, createdByUserId: string): boolean {
  return isImportManager(auth) || auth.userId === createdByUserId;
}


const retentionPolicySchema = z.object({
  retentionDays: z.number().int().min(30).max(365),
}).strict();
const purgeConfirmationSchema = z.object({ confirm: z.literal(true) }).strict();

function retentionExpired(createdAt: string | Date, retentionDays: number, rowsPurgedAt?: string | Date | null): boolean {
  return Boolean(rowsPurgedAt) ||
    new Date(createdAt).getTime() <= Date.now() - retentionDays * 86_400_000;
}

function managerOnly(response: Response, auth: AuthContext): boolean {
  if (isImportManager(auth)) return true;
  response.status(403).json({
    error: { code: "FORBIDDEN", message: "Only CRM admins and sales managers can manage import retention." },
  });
  return false;
}

leadImportsRouter.get("/retention", async (request, response, next) => {
  if (!managerOnly(response, request.auth!)) return;
  try {
    const result = await pool.query(
      "WITH policy AS (" +
        " SELECT COALESCE((SELECT retention_days FROM lead_import_retention_policies WHERE organization_id = $1), 90)::int AS retention_days" +
      "), expired_jobs AS (" +
        " SELECT j.id FROM lead_import_jobs j CROSS JOIN policy p" +
        " WHERE j.organization_id = $1 AND j.rows_purged_at IS NULL" +
        " AND j.created_at <= now() - (p.retention_days * interval '1 day')" +
      ") " +
      "SELECT (SELECT retention_days FROM policy) AS retention_days," +
      " (SELECT count(*)::int FROM expired_jobs) AS pending_import_count," +
      " (SELECT count(*)::int FROM lead_import_rows r JOIN expired_jobs e ON e.id = r.import_job_id WHERE r.organization_id = $1)::int AS pending_row_count",
      [request.auth!.organizationId],
    );
    response.json({
      data: {
        retentionDays: Number(result.rows[0].retention_days),
        minimumRetentionDays: 30,
        maximumRetentionDays: 365,
        pendingImportCount: Number(result.rows[0].pending_import_count),
        pendingRowCount: Number(result.rows[0].pending_row_count),
      },
    });
  } catch (error) { next(error); }
});

leadImportsRouter.put("/retention", async (request, response, next) => {
  if (!managerOnly(response, request.auth!)) return;
  const parsed = retentionPolicySchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Choose a retention period from 30 to 365 days.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO lead_import_retention_policies(organization_id, retention_days, updated_at)" +
      " VALUES ($1, $2, now())" +
      " ON CONFLICT (organization_id) DO UPDATE SET retention_days = EXCLUDED.retention_days, updated_at = now()",
      [request.auth!.organizationId, parsed.data.retentionDays],
    );
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata)" +
      " VALUES ($1, $2, 'organization', $1, 'lead_import.retention_updated', $3::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, JSON.stringify({ retentionDays: parsed.data.retentionDays })],
    );
    await client.query("COMMIT");
    response.json({ data: { retentionDays: parsed.data.retentionDays } });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

leadImportsRouter.post("/retention/purge", async (request, response, next) => {
  if (!managerOnly(response, request.auth!)) return;
  if (!purgeConfirmationSchema.safeParse(request.body).success) {
    validationError(response, "Confirm the purge explicitly with { confirm: true }.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const policy = await client.query(
      "SELECT COALESCE((SELECT retention_days FROM lead_import_retention_policies WHERE organization_id = $1), 90)::int AS retention_days",
      [request.auth!.organizationId],
    );
    const days = Number(policy.rows[0].retention_days);
    const expired = await client.query(
      "SELECT id FROM lead_import_jobs" +
      " WHERE organization_id = $1 AND rows_purged_at IS NULL" +
      " AND created_at <= now() - ($2 * interval '1 day')" +
      " FOR UPDATE SKIP LOCKED",
      [request.auth!.organizationId, days],
    );
    const importIds = expired.rows.map((row: { id: string }) => row.id);
    let deletedRows = 0;
    if (importIds.length) {
      const deleted = await client.query(
        "DELETE FROM lead_import_rows WHERE organization_id = $1 AND import_job_id = ANY($2::uuid[])",
        [request.auth!.organizationId, importIds],
      );
      deletedRows = deleted.rowCount ?? 0;
      await client.query(
        "UPDATE lead_import_jobs SET rows_purged_at = now()" +
        " WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND rows_purged_at IS NULL",
        [request.auth!.organizationId, importIds],
      );
      await client.query(
        "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata)" +
        " VALUES ($1, $2, 'organization', $1, 'lead_import.rows_purged', $3::jsonb)",
        [request.auth!.organizationId, request.auth!.userId, JSON.stringify({
          retentionDays: days,
          importCount: importIds.length,
          rowCount: deletedRows,
        })],
      );
    }
    await client.query("COMMIT");
    response.json({
      data: {
        retentionDays: days,
        purgedImportCount: importIds.length,
        purgedRowCount: deletedRows,
        historyPreserved: true,
        importedLeadsPreserved: true,
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

leadImportsRouter.get("/", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "20"), 10) || 20));
    const manager = isImportManager(request.auth!);
    const ownerFilter = manager ? "" : " AND j.created_by_user_id = $2";
    const values: unknown[] = manager
      ? [request.auth!.organizationId]
      : [request.auth!.organizationId, request.auth!.userId];
    const count = await pool.query(
      "SELECT count(*)::int AS total FROM lead_import_jobs j WHERE j.organization_id = $1" + ownerFilter,
      values,
    );
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      "SELECT j.*, (j.rows_purged_at IS NOT NULL OR j.created_at <= now() - (COALESCE(p.retention_days, 90) * interval '1 day')) AS retention_expired" +
      " FROM lead_import_jobs j LEFT JOIN lead_import_retention_policies p ON p.organization_id = j.organization_id" +
      " WHERE j.organization_id = $1" + ownerFilter +
      " ORDER BY j.created_at DESC, j.id DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values,
    );
    response.json({
      data: rows.rows.map(jobDto),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

leadImportsRouter.post("/preview", async (request, response, next) => {
  const parsed = previewSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide a CSV file name, content, idempotency key and valid column mapping.");
    return;
  }

  const value = parsed.data;
  if (Buffer.byteLength(value.csvText, "utf8") > 512 * 1024) {
    response.status(413).json({ error: { code: "CSV_TOO_LARGE", message: "CSV uploads are limited to 512 KiB." } });
    return;
  }

  let records: string[][];
  try {
    records = parseCsv(value.csvText, { maxRows: 5001, maxColumns: 50 });
  } catch (error) {
    const message = error instanceof CsvParseError ? error.message : "CSV could not be parsed.";
    validationError(response, message);
    return;
  }

  const headers = (records[0] ?? []).map((header) => header.replace(/^\uFEFF/, "").trim());
  if (!headers.length || headers.every((header) => !header)) {
    validationError(response, "The CSV must contain a header row.");
    return;
  }
  if (records.length < 2) {
    validationError(response, "The CSV must contain at least one data row.");
    return;
  }

  const mapping = stableMapping(value.mapping);
  const selectedColumns = Object.values(mapping).filter((column): column is number => typeof column === "number");
  if (new Set(selectedColumns).size !== selectedColumns.length) {
    validationError(response, "Map each lead field to a different CSV column.");
    return;
  }
  if (selectedColumns.some((column) => column >= headers.length)) {
    validationError(response, "A mapped column is outside the CSV header.");
    return;
  }

  const csvSha256 = createHash("sha256").update(value.csvText, "utf8").digest("hex");
  const organizationId = request.auth!.organizationId;
  const actorUserId = request.auth!.userId;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const existing = await client.query(
      `SELECT * FROM lead_import_jobs
       WHERE organization_id = $1 AND idempotency_key = $2
       FOR UPDATE`,
      [organizationId, value.idempotencyKey],
    );
    if (existing.rowCount) {
      const job = existing.rows[0];
      const allowed = canManageImport(request.auth!, job.created_by_user_id);
      const policy = await client.query(
        "SELECT COALESCE((SELECT retention_days FROM lead_import_retention_policies WHERE organization_id = $1), 90)::int AS retention_days",
        [organizationId],
      );
      const expired = retentionExpired(job.created_at, Number(policy.rows[0].retention_days), job.rows_purged_at);
      if (!allowed) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "IMPORT_NOT_FOUND", message: "Lead import was not found." } });
        return;
      }
      if (expired) {
        await client.query("ROLLBACK");
        response.status(410).json({ error: { code: "IMPORT_RETENTION_EXPIRED", message: "This import's row data has expired and can no longer be previewed or committed." } });
        return;
      }
      const sameRequest = job.csv_sha256.trim() === csvSha256 &&
        JSON.stringify(stableMapping(job.mapping as Mapping)) === JSON.stringify(mapping);
      await client.query("ROLLBACK");
      if (!sameRequest) {
        response.status(409).json({
          error: { code: "IMPORT_IDEMPOTENCY_KEY_REUSED", message: "This idempotency key was already used for different CSV content or mapping." },
        });
        return;
      }
      response.status(200).json({ data: jobDto(job), reused: true });
      return;
    }

    const parsedRows: {
      rowNumber: number;
      data: LeadValues;
      errors: string[];
      candidates: Candidate[];
      status: "valid" | "invalid" | "duplicate";
    }[] = [];

    for (let offset = 1; offset < records.length; offset += 1) {
      const record = records[offset];
      if (record.every((cell) => cell.trim() === "")) continue;
      const validated = validateLeadRow(record, mapping);
      parsedRows.push({
        rowNumber: offset + 1,
        data: validated.data,
        errors: validated.errors,
        candidates: [],
        status: validated.errors.length ? "invalid" : "valid",
      });
    }
    if (!parsedRows.length) {
      await client.query("ROLLBACK");
      validationError(response, "The CSV has no non-empty data rows.");
      return;
    }

    const emails = [...new Set(parsedRows
      .filter((row) => row.data.normalizedEmail)
      .map((row) => row.data.normalizedEmail as string))];
    const existingLeads = emails.length
      ? await client.query(
          `SELECT id, first_name, last_name, email, normalized_email
           FROM leads
           WHERE organization_id = $1 AND normalized_email = ANY($2::text[])`,
          [organizationId, emails],
        )
      : { rows: [] as Record<string, any>[] };
    const matches = new Map<string, Candidate[]>();
    for (const lead of existingLeads.rows) {
      const email = lead.normalized_email as string;
      const candidates = matches.get(email) ?? [];
      candidates.push({
        type: "existing",
        leadId: lead.id,
        firstName: lead.first_name,
        lastName: lead.last_name,
        email: lead.email,
      });
      matches.set(email, candidates);
    }

    const firstRowsByEmail = new Map<string, number>();
    for (const row of parsedRows) {
      const email = row.data.normalizedEmail;
      if (!email) continue;
      const existingCandidates = matches.get(email) ?? [];
      if (existingCandidates.length) {
        row.candidates.push(...existingCandidates);
      } else if (row.status === "valid" && firstRowsByEmail.has(email)) {
        row.candidates.push({
          type: "row",
          rowNumber: firstRowsByEmail.get(email),
        });
      } else if (row.status === "valid") {
        firstRowsByEmail.set(email, row.rowNumber);
      }
      if (row.status === "valid" && row.candidates.length) row.status = "duplicate";
    }

    const validRows = parsedRows.filter((row) => row.status === "valid").length;
    const invalidRows = parsedRows.filter((row) => row.status === "invalid").length;
    const duplicateRows = parsedRows.filter((row) => row.status === "duplicate").length;
    const fileName = value.fileName.split(/[\\/]/).pop() || "leads.csv";

    const created = await client.query(
      `INSERT INTO lead_import_jobs(
         organization_id, created_by_user_id, idempotency_key, file_name,
         csv_sha256, mapping, status, total_rows, valid_rows, invalid_rows, duplicate_rows
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,'previewed',$7,$8,$9,$10)
       ON CONFLICT (organization_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        organizationId, actorUserId, value.idempotencyKey, fileName,
        csvSha256, JSON.stringify(mapping), parsedRows.length, validRows, invalidRows, duplicateRows,
      ],
    );

    if (!created.rowCount) {
      const concurrent = await client.query(
        "SELECT * FROM lead_import_jobs WHERE organization_id = $1 AND idempotency_key = $2",
        [organizationId, value.idempotencyKey],
      );
      const job = concurrent.rows[0];
      const allowed = job && canManageImport(request.auth!, job.created_by_user_id);
      await client.query("ROLLBACK");
      if (!allowed) {
        response.status(404).json({ error: { code: "IMPORT_NOT_FOUND", message: "Lead import was not found." } });
        return;
      }
      if (job && job.csv_sha256.trim() === csvSha256 &&
          JSON.stringify(stableMapping(job.mapping as Mapping)) === JSON.stringify(mapping)) {
        response.status(200).json({ data: jobDto(job), reused: true });
      } else {
        response.status(409).json({
          error: { code: "IMPORT_IDEMPOTENCY_KEY_REUSED", message: "This idempotency key is already being used by another import." },
        });
      }
      return;
    }

    const jobId = created.rows[0].id as string;
    for (const row of parsedRows) {
      await client.query(
        `INSERT INTO lead_import_rows(
           organization_id, import_job_id, row_number, mapped_data,
           status, errors, duplicate_candidates
         ) VALUES ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7::jsonb)`,
        [
          organizationId, jobId, row.rowNumber,
          JSON.stringify(row.data), row.status,
          JSON.stringify(row.errors), JSON.stringify(row.candidates),
        ],
      );
    }
    await client.query("COMMIT");

    response.status(201).json({
      data: {
        id: jobId,
        fileName,
        status: "previewed",
        totalRows: parsedRows.length,
        validRows,
        invalidRows,
        duplicateRows,
      },
      reused: false,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

leadImportsRouter.get("/:importId", async (request, response, next) => {
  if (!isUuid(request.params.importId)) {
    validationError(response, "Provide a valid import ID.");
    return;
  }
  try {
    const organizationId = request.auth!.organizationId;
    const job = await pool.query(
      "SELECT * FROM lead_import_jobs WHERE id = $1 AND organization_id = $2",
      [request.params.importId, organizationId],
    );
    if (!job.rowCount || !canManageImport(request.auth!, job.rows[0].created_by_user_id)) {
      response.status(404).json({ error: { code: "IMPORT_NOT_FOUND", message: "Lead import was not found." } });
      return;
    }

    const retention = await pool.query(
      "SELECT COALESCE((SELECT retention_days FROM lead_import_retention_policies WHERE organization_id = $1), 90)::int AS retention_days",
      [organizationId],
    );
    const retentionDays = Number(retention.rows[0].retention_days);
    const expired = retentionExpired(job.rows[0].created_at, retentionDays, job.rows[0].rows_purged_at);
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "50"), 10) || 50));
    const status = request.query.status;
    if (status !== undefined && (
      typeof status !== "string" ||
      !["valid", "invalid", "duplicate", "imported"].includes(status)
    )) {
      validationError(response, "Choose a valid import-row status.");
      return;
    }
    if (expired) {
      response.json({
        data: { ...jobDto(job.rows[0]), retentionExpired: true, retentionDays },
        rows: [],
        meta: { page, pageSize, total: 0 },
      });
      return;
    }
    const values: unknown[] = [organizationId, request.params.importId];
    const statusClause = status ? (values.push(status), " AND status = $" + values.length) : "";
    const count = await pool.query(
      "SELECT count(*)::int AS total FROM lead_import_rows WHERE organization_id = $1 AND import_job_id = $2" + statusClause,
      values,
    );
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      `SELECT * FROM lead_import_rows
       WHERE organization_id = $1 AND import_job_id = $2${statusClause}
       ORDER BY row_number ASC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    response.json({
      data: jobDto(job.rows[0]),
      rows: rows.rows.map(rowDto),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

leadImportsRouter.post("/:importId/commit", async (request, response, next) => {
  if (!isUuid(request.params.importId)) {
    validationError(response, "Provide a valid import ID.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query(
      `SELECT * FROM lead_import_jobs
       WHERE id = $1 AND organization_id = $2
       FOR UPDATE`,
      [request.params.importId, request.auth!.organizationId],
    );
    if (!jobResult.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "IMPORT_NOT_FOUND", message: "Lead import was not found." } });
      return;
    }

    const job = jobResult.rows[0];
    if (!canManageImport(request.auth!, job.created_by_user_id)) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "IMPORT_NOT_FOUND", message: "Lead import was not found." } });
      return;
    }
    if (job.status === "committed") {
      await client.query("ROLLBACK");
      response.json({ data: job.result, alreadyCommitted: true });
      return;
    }

    const retention = await client.query(
      "SELECT COALESCE((SELECT retention_days FROM lead_import_retention_policies WHERE organization_id = $1), 90)::int AS retention_days",
      [request.auth!.organizationId],
    );
    if (retentionExpired(job.created_at, Number(retention.rows[0].retention_days), job.rows_purged_at)) {
      await client.query("ROLLBACK");
      response.status(410).json({ error: { code: "IMPORT_RETENTION_EXPIRED", message: "This preview has expired and can no longer be committed." } });
      return;
    }

    const rows = await client.query(
      `SELECT id, row_number, mapped_data
       FROM lead_import_rows
       WHERE organization_id = $1 AND import_job_id = $2 AND status = 'valid'
       ORDER BY row_number ASC
       FOR UPDATE`,
      [request.auth!.organizationId, job.id],
    );

    let importedRows = 0;
    let racedDuplicateRows = 0;
    const importedLeadIds: string[] = [];
    for (const row of rows.rows) {
      const value = row.mapped_data as LeadValues;
      const inserted = await client.query(
        `INSERT INTO leads(
           organization_id, first_name, last_name, email, normalized_email,
           company_name, job_title, source, owner_user_id, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          request.auth!.organizationId, value.firstName, value.lastName,
          value.email, value.normalizedEmail, value.companyName, value.jobTitle,
          value.source, request.auth!.userId,
        ],
      );

      if (!inserted.rowCount) {
        racedDuplicateRows += 1;
        await client.query(
          `UPDATE lead_import_rows
           SET status = 'duplicate',
               duplicate_candidates = '[{"type":"concurrent"}]'::jsonb
           WHERE id = $1 AND organization_id = $2`,
          [row.id, request.auth!.organizationId],
        );
        continue;
      }

      const leadId = inserted.rows[0].id as string;
      importedLeadIds.push(leadId);
      importedRows += 1;
      await client.query(
        "UPDATE lead_import_rows SET status = 'imported', imported_lead_id = $3 WHERE id = $1 AND organization_id = $2",
        [row.id, request.auth!.organizationId, leadId],
      );
      await client.query(
        `INSERT INTO audit_events(
           organization_id, actor_user_id, entity_type, entity_id, action, metadata
         ) VALUES ($1,$2,'lead',$3,'lead.imported',$4::jsonb)`,
        [
          request.auth!.organizationId, request.auth!.userId, leadId,
          JSON.stringify({ importJobId: job.id, rowNumber: row.row_number }),
        ],
      );
      await enqueueAutomationEvent(client, {
        organizationId: request.auth!.organizationId,
        actorUserId: request.auth!.userId,
        eventType: "lead.created",
        leadId,
        payload: {
          status: "new",
          source: value.source,
          hasCompany: Boolean(value.companyName),
          ownerUserId: request.auth!.userId,
        },
      });
    }

    const skippedRows = Number(job.invalid_rows) + Number(job.duplicate_rows) + racedDuplicateRows;
    const result = {
      importId: job.id,
      status: "committed",
      totalRows: Number(job.total_rows),
      importedRows,
      invalidRows: Number(job.invalid_rows),
      duplicateRows: Number(job.duplicate_rows) + racedDuplicateRows,
      skippedRows,
      importedLeadIds,
    };
    await client.query(
      `UPDATE lead_import_jobs
       SET status = 'committed', imported_rows = $3, skipped_rows = $4,
           result = $5::jsonb, committed_at = now()
       WHERE id = $1 AND organization_id = $2`,
      [job.id, request.auth!.organizationId, importedRows, skippedRows, JSON.stringify(result)],
    );
    await client.query(
      `INSERT INTO audit_events(
         organization_id, actor_user_id, entity_type, entity_id, action, metadata
       ) VALUES ($1,$2,'lead_import',$3,'lead_import.committed',$4::jsonb)`,
      [
        request.auth!.organizationId, request.auth!.userId, job.id,
        JSON.stringify({ importedRows, skippedRows, invalidRows: Number(job.invalid_rows), duplicateRows: Number(job.duplicate_rows) + racedDuplicateRows }),
      ],
    );
    await client.query("COMMIT");
    response.json({ data: result, alreadyCommitted: false });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

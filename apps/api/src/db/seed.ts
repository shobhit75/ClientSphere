import bcrypt from "bcryptjs";
import { pool } from "./pool";

async function seed(): Promise<void> {
  const name = process.env.BOOTSTRAP_ORG_NAME?.trim();
  const slug = process.env.BOOTSTRAP_ORG_SLUG?.trim();
  const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim();
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!name || !slug || !fullName || !email || !password || password.length < 14) {
    throw new Error("Set bootstrap organization/admin variables and a BOOTSTRAP_ADMIN_PASSWORD of at least 14 characters.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const org = await client.query(
      "INSERT INTO organizations(name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id",
      [name, slug]
    );
    const hash = await bcrypt.hash(password, 12);
    const user = await client.query(
      "INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash, is_active = TRUE, updated_at = now() RETURNING id",
      [email, fullName, hash]
    );
    await client.query(
      "INSERT INTO organization_memberships(organization_id, user_id, role) VALUES ($1, $2, 'crm_admin') ON CONFLICT (organization_id, user_id) DO UPDATE SET role = 'crm_admin', is_active = TRUE",
      [org.rows[0].id, user.rows[0].id]
    );
    await client.query("COMMIT");
    console.log("Bootstrap administrator provisioned for " + email);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
seed().catch((error: unknown) => { console.error("Seed failed", error); process.exitCode = 1; });

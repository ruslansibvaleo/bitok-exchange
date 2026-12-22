const express = require("express");
const { getPool } = require("../db");
const { requireAuth, requireRole } = require("../auth");

const router = express.Router();
const canWrite = [requireAuth, requireRole("admin", "operator")];

function cleanText(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maxLength) : null;
}

function validId(value) { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }

function validEmail(value) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const search = cleanText(req.query.search, 100);
    const values = [];
    let where = "";
    if (search) {
      values.push(`%${search}%`);
      where = "WHERE full_name ILIKE $1 OR phone ILIKE $1 OR email ILIKE $1";
    }
    const count = await getPool().query(`SELECT COUNT(*)::int AS total FROM clients ${where}`, values);
    values.push(limit, offset);
    const result = await getPool().query(
      `SELECT id, full_name, phone, email, notes, created_at, updated_at
       FROM clients ${where}
       ORDER BY created_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    res.json({ items: result.rows, total: count.rows[0].total, limit, offset });
  } catch (error) { next(error); }
});

router.get("/:id", requireAuth, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid client id" });
  try {
    const result = await getPool().query(
      "SELECT id, full_name, phone, email, notes, created_at, updated_at FROM clients WHERE id = $1",
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Client not found" });
    res.json({ client: result.rows[0] });
  } catch (error) { next(error); }
});

router.post("/", ...canWrite, async (req, res, next) => {
  try {
    const fullName = cleanText(req.body.fullName, 200);
    const phone = cleanText(req.body.phone, 40);
    const email = cleanText(req.body.email, 254)?.toLowerCase() || null;
    const notes = cleanText(req.body.notes, 5000);
    if (!fullName) return res.status(400).json({ error: "Client name is required" });
    if (!validEmail(email)) return res.status(400).json({ error: "Invalid email address" });

    const result = await getPool().query(
      `INSERT INTO clients (full_name, phone, email, notes, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, phone, email, notes, created_at, updated_at`,
      [fullName, phone, email, notes, req.user.id]
    );
    const client = result.rows[0];
    await getPool().query(
      `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent)
       VALUES ($1, 'client.created', 'client', $2, $3, $4, $5)`,
      [req.user.id, client.id, JSON.stringify({ fullName }), req.ip, req.get("user-agent") || null]
    );
    res.status(201).json({ client });
  } catch (error) { next(error); }
});

router.patch("/:id", ...canWrite, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid client id" });
  try {
    const allowed = ["fullName", "phone", "email", "notes"];
    if (!req.body || !Object.keys(req.body).some((key) => allowed.includes(key)) ||
        Object.keys(req.body).some((key) => !allowed.includes(key))) {
      return res.status(400).json({ error: "Provide only fullName, phone, email or notes" });
    }
    const current = await getPool().query("SELECT id FROM clients WHERE id = $1", [req.params.id]);
    if (!current.rowCount) return res.status(404).json({ error: "Client not found" });

    const fields = [];
    const values = [];
    const mapping = { fullName: "full_name", phone: "phone", email: "email", notes: "notes" };
    for (const key of allowed) {
      if (!Object.prototype.hasOwnProperty.call(req.body, key)) continue;
      let value = req.body[key];
      if (key === "fullName") value = cleanText(value, 200);
      if (key === "phone") value = cleanText(value, 40);
      if (key === "email") value = cleanText(value, 254)?.toLowerCase() || null;
      if (key === "notes") value = cleanText(value, 5000);
      if (key === "fullName" && !value) return res.status(400).json({ error: "Client name cannot be empty" });
      if (key === "email" && !validEmail(value)) return res.status(400).json({ error: "Invalid email address" });
      values.push(value);
      fields.push(`${mapping[key]} = $${values.length}`);
    }
    values.push(req.params.id);
    const result = await getPool().query(
      `UPDATE clients SET ${fields.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING id, full_name, phone, email, notes, created_at, updated_at`,
      values
    );
    await getPool().query(
      `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, ip_address, user_agent)
       VALUES ($1, 'client.updated', 'client', $2, $3, $4)`,
      [req.user.id, req.params.id, req.ip, req.get("user-agent") || null]
    );
    res.json({ client: result.rows[0] });
  } catch (error) { next(error); }
});

module.exports = router;

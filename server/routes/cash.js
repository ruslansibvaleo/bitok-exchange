const express = require("express");
const { getPool } = require("../db");
const { requireAuth, requireRole } = require("../auth");

const router = express.Router();
const read = [requireAuth];
const manage = [requireAuth, requireRole("admin", "cashier")];
const currencies = new Set(["USD", "KGS", "RUB", "USDT", "EUR", "BTC", "ETH"]);

function validId(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function cleanText(value, max) {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result ? result.slice(0, max) : null;
}
function parseAmount(value) {
  const raw = String(value ?? "");
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? raw : null;
}
function parseCurrency(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return currencies.has(code) ? code : null;
}
async function audit(db, req, action, entityId, details) {
  await db.query(
    `INSERT INTO staff_audit_log
     (actor_id, action, entity_type, entity_id, details, ip_address, user_agent)
     VALUES ($1, $2, 'cash', $3, $4, $5, $6)`,
    [req.user.id, action, entityId, JSON.stringify(details || {}), req.ip, req.get("user-agent") || null]
  );
}

router.get("/accounts", ...read, async (_req, res, next) => {
  try {
    const result = await getPool().query(
      "SELECT id, name, currency, balance, is_active, created_at FROM cash_accounts ORDER BY currency, name"
    );
    res.json({ accounts: result.rows });
  } catch (error) { next(error); }
});

router.post("/accounts", ...manage, requireRole("admin"), async (req, res, next) => {
  try {
    const name = cleanText(req.body?.name, 100);
    const currency = parseCurrency(req.body?.currency);
    if (!name || !currency) return res.status(400).json({ error: "Valid account name and currency are required" });
    const result = await getPool().query(
      `INSERT INTO cash_accounts (name, currency)
       VALUES ($1, $2)
       ON CONFLICT (name, currency) DO NOTHING
       RETURNING id, name, currency, balance, is_active, created_at`,
      [name, currency]
    );
    if (!result.rowCount) return res.status(409).json({ error: "Cash account already exists" });
    await getPool().query(
      `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent)
       VALUES ($1, 'cash.account_created', 'cash_account', $2, $3, $4, $5)`,
      [req.user.id, result.rows[0].id, JSON.stringify({ name, currency }), req.ip, req.get("user-agent") || null]
    );
    res.status(201).json({ account: result.rows[0] });
  } catch (error) { next(error); }
});

router.patch("/accounts/:id", ...manage, requireRole("admin"), async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid account id" });
  if (typeof req.body?.isActive !== "boolean") {
    return res.status(400).json({ error: "isActive must be a boolean" });
  }
  try {
    const result = await getPool().query(
      "UPDATE cash_accounts SET is_active = $1 WHERE id = $2 RETURNING id, name, currency, balance, is_active, created_at",
      [req.body.isActive, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Cash account not found" });
    await getPool().query(
      `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent)
       VALUES ($1, 'cash.account_status_changed', 'cash_account', $2, $3, $4, $5)`,
      [req.user.id, req.params.id, JSON.stringify({ isActive: req.body.isActive }), req.ip, req.get("user-agent") || null]
    );
    res.json({ account: result.rows[0] });
  } catch (error) { next(error); }
});

router.get("/transactions", ...read, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const values = [];
    const conditions = [];
    if (req.query.accountId) {
      if (!validId(req.query.accountId)) return res.status(400).json({ error: "Invalid account id" });
      values.push(req.query.accountId);
      conditions.push(`(t.account_id = $${values.length} OR t.counterparty_account_id = $${values.length})`);
    }
    if (req.query.type) {
      if (!["income", "expense", "transfer", "request_settlement", "reversal"].includes(req.query.type)) {
        return res.status(400).json({ error: "Invalid transaction type" });
      }
      values.push(req.query.type);
      conditions.push(`t.transaction_type = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const count = await getPool().query(`SELECT COUNT(*)::int AS total FROM cash_transactions t ${where}`, values);
    values.push(limit, offset);
    const result = await getPool().query(
      `SELECT t.*, a.name AS account_name, b.name AS counterparty_account_name
       FROM cash_transactions t
       JOIN cash_accounts a ON a.id = t.account_id
       LEFT JOIN cash_accounts b ON b.id = t.counterparty_account_id
       ${where} ORDER BY t.created_at DESC, t.id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    res.json({ items: result.rows, total: count.rows[0].total, limit, offset });
  } catch (error) { next(error); }
});

router.post("/transactions", ...manage, async (req, res, next) => {
  const type = req.body?.type;
  const accountId = req.body?.accountId;
  const counterpartyId = req.body?.counterpartyAccountId;
  const amount = parseAmount(req.body?.amount);
  const description = cleanText(req.body?.description, 1000);
  if (!["income", "expense", "transfer"].includes(type)) {
    return res.status(400).json({ error: "Type must be income, expense or transfer" });
  }
  if (!validId(accountId) || !amount) {
    return res.status(400).json({ error: "Valid account id and positive amount are required" });
  }
  if (type === "transfer" && (!validId(counterpartyId) || counterpartyId === accountId)) {
    return res.status(400).json({ error: "Transfer requires a different destination account" });
  }
  if (type !== "transfer" && counterpartyId) {
    return res.status(400).json({ error: "Counterparty account is only valid for transfers" });
  }

  let db;
  try {
    db = await getPool().connect();
    await db.query("BEGIN");
    const ids = type === "transfer" ? [accountId, counterpartyId] : [accountId];
    const locked = await db.query(
      "SELECT id, currency, balance, is_active FROM cash_accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
      [ids]
    );
    if (locked.rowCount !== ids.length || locked.rows.some((row) => !row.is_active)) {
      await db.query("ROLLBACK");
      return res.status(404).json({ error: "Cash account not found or inactive" });
    }
    const byId = new Map(locked.rows.map((row) => [row.id, row]));
    const source = byId.get(accountId);
    const destination = type === "transfer" ? byId.get(counterpartyId) : null;
    if (destination && destination.currency !== source.currency) {
      await db.query("ROLLBACK");
      return res.status(400).json({ error: "Transfers between different currencies are not allowed" });
    }
    if (type === "expense" || type === "transfer") {
      const debit = await db.query(
        "UPDATE cash_accounts SET balance = balance - $1::numeric WHERE id = $2 AND balance >= $1::numeric RETURNING id",
        [amount, accountId]
      );
      if (!debit.rowCount) {
        await db.query("ROLLBACK");
        return res.status(409).json({ error: "Insufficient cash balance" });
      }
    }
    if (type === "income") {
      await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [amount, accountId]);
    } else if (type === "transfer") {
      await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [amount, counterpartyId]);
    }
    const inserted = await db.query(
      `INSERT INTO cash_transactions
       (transaction_type, account_id, counterparty_account_id, amount, currency, description, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [type, accountId, destination?.id || null, amount, source.currency, description, req.user.id]
    );
    await audit(db, req, `cash.${type}`, inserted.rows[0].id, { accountId, counterpartyAccountId: destination?.id || null, amount, currency: source.currency });
    await db.query("COMMIT");
    res.status(201).json({ transaction: inserted.rows[0] });
  } catch (error) {
    if (db) await db.query("ROLLBACK");
    next(error);
  } finally { if (db) db.release(); }
});

router.post("/transactions/:id/reverse", ...manage, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid transaction id" });
  const reason = cleanText(req.body?.reason, 1000);
  if (!reason) return res.status(400).json({ error: "A reversal reason is required" });
  let db;
  try {
    db = await getPool().connect();
    await db.query("BEGIN");
    const originalResult = await db.query(
      "SELECT * FROM cash_transactions WHERE id = $1 FOR UPDATE",
      [req.params.id]
    );
    if (!originalResult.rowCount) {
      await db.query("ROLLBACK");
      return res.status(404).json({ error: "Transaction not found" });
    }
    const original = originalResult.rows[0];
    if (original.request_id) {
      await db.query("ROLLBACK");
      return res.status(409).json({ error: "Request settlement entries must be reversed as a pair through the request settlement endpoint" });
    }
    if (original.transaction_type === "reversal") {
      await db.query("ROLLBACK");
      return res.status(409).json({ error: "A reversal cannot be reversed" });
    }
    const already = await db.query("SELECT id FROM cash_transactions WHERE reversal_of_id = $1", [original.id]);
    if (already.rowCount) {
      await db.query("ROLLBACK");
      return res.status(409).json({ error: "Transaction has already been reversed" });
    }
    const ids = original.counterparty_account_id
      ? [original.account_id, original.counterparty_account_id]
      : [original.account_id];
    const locked = await db.query(
      "SELECT id, currency, balance, is_active FROM cash_accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
      [ids]
    );
    if (locked.rowCount !== ids.length) {
      await db.query("ROLLBACK");
      return res.status(409).json({ error: "Original cash account no longer exists" });
    }
    const byId = new Map(locked.rows.map((row) => [row.id, row]));
    const source = byId.get(original.account_id);
    const destination = original.counterparty_account_id ? byId.get(original.counterparty_account_id) : null;
    if (original.transaction_type === "income") {
      const debit = await db.query(
        "UPDATE cash_accounts SET balance = balance - $1::numeric WHERE id = $2 AND balance >= $1::numeric RETURNING id",
        [original.amount, original.account_id]
      );
      if (!debit.rowCount) {
        await db.query("ROLLBACK");
        return res.status(409).json({ error: "Cannot reverse income: funds have already been spent" });
      }
    } else if (original.transaction_type === "expense") {
      await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [original.amount, original.account_id]);
    } else if (original.transaction_type === "transfer") {
      const debit = await db.query(
        "UPDATE cash_accounts SET balance = balance - $1::numeric WHERE id = $2 AND balance >= $1::numeric RETURNING id",
        [original.amount, original.counterparty_account_id]
      );
      if (!debit.rowCount) {
        await db.query("ROLLBACK");
        return res.status(409).json({ error: "Cannot reverse transfer: destination funds are no longer available" });
      }
      await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [original.amount, original.account_id]);
    }
    const reversal = await db.query(
      `INSERT INTO cash_transactions
       (transaction_type, account_id, counterparty_account_id, amount, currency, description, created_by, reversal_of_id)
       VALUES ('reversal', $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [original.account_id, original.counterparty_account_id, original.amount, original.currency, reason, req.user.id, original.id]
    );
    await audit(db, req, "cash.reversed", reversal.rows[0].id, { originalTransactionId: original.id, reason });
    await db.query("COMMIT");
    res.status(201).json({ transaction: reversal.rows[0] });
  } catch (error) {
    if (db) await db.query("ROLLBACK");
    if (error.code === "23505") return res.status(409).json({ error: "Transaction has already been reversed" });
    next(error);
  } finally { if (db) db.release(); }
});

module.exports = router;

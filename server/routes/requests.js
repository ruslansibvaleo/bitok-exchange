const express = require("express");
const { getPool } = require("../db");
const { requireAuth, requireRole } = require("../auth");

const router = express.Router();
const writable = [requireAuth, requireRole("admin", "operator")];
const statuses = new Set(["pending", "processing", "completed", "cancelled"]);
const operationTypes = new Set(["buy", "sell", "transfer"]);
const currencies = new Set(["USD", "KGS", "RUB", "USDT", "EUR", "BTC", "ETH"]);

function text(value, max) {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result ? result.slice(0, max) : null;
}
function amount(value, { allowZero = false } = {}) {
  const raw = String(value ?? "");
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isFinite(number) && (allowZero ? number >= 0 : number > 0) ? raw : null;
}
function validId(value) { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function currency(value) {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  return currencies.has(normalized) ? normalized : null;
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const values = [];
    const conditions = [];
    if (req.query.status) {
      if (!statuses.has(req.query.status)) return res.status(400).json({ error: "Invalid status filter" });
      values.push(req.query.status);
      conditions.push(`r.status = $${values.length}`);
    }
    if (req.query.clientId) {
      if (!validId(req.query.clientId)) return res.status(400).json({ error: "Invalid client id" });
      values.push(req.query.clientId);
      conditions.push(`r.client_id = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const count = await getPool().query(`SELECT COUNT(*)::int AS total FROM exchange_requests r ${where}`, values);
    values.push(limit, offset);
    const result = await getPool().query(
      `SELECT r.*, c.full_name AS client_name, c.phone AS client_phone
       FROM exchange_requests r LEFT JOIN clients c ON c.id = r.client_id
       ${where} ORDER BY r.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    res.json({ items: result.rows, total: count.rows[0].total, limit, offset });
  } catch (error) { next(error); }
});

router.get("/:id", requireAuth, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid request id" });
  try {
    const result = await getPool().query(
      `SELECT r.*, c.full_name AS client_name, c.phone AS client_phone
       FROM exchange_requests r LEFT JOIN clients c ON c.id = r.client_id WHERE r.id = $1`,
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Request not found" });
    const history = await getPool().query(
      "SELECT id, old_status, new_status, comment, changed_at, changed_by FROM request_status_history WHERE request_id = $1 ORDER BY changed_at",
      [req.params.id]
    );
    res.json({ request: result.rows[0], history: history.rows });
  } catch (error) { next(error); }
});

router.post("/", ...writable, async (req, res, next) => {
  try {
    const body = req.body || {};
    const operationType = body.operationType;
    const fromCurrency = currency(body.fromCurrency);
    const toCurrency = currency(body.toCurrency);
    const fromAmount = amount(body.fromAmount);
    const toAmount = amount(body.toAmount);
    if (!operationTypes.has(operationType) || !fromCurrency || !toCurrency || !fromAmount || toAmount === null) {
      return res.status(400).json({ error: "Invalid operation type, currencies or amounts" });
    }
    if (fromCurrency === toCurrency) return res.status(400).json({ error: "Currencies must be different" });
    const clientId = body.clientId ? text(body.clientId, 50) : null;
    if (clientId && !validId(clientId)) return res.status(400).json({ error: "Invalid client id" });
    const comment = text(body.comment, 2000);
    const db = await getPool().connect();
    let request;
    try {
      await db.query("BEGIN");
      const result = await db.query(
        `INSERT INTO exchange_requests
         (client_id, created_by, operation_type, from_currency, to_currency, from_amount, to_amount, comment)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [clientId, req.user.id, operationType, fromCurrency, toCurrency, fromAmount, toAmount, comment]
      );
      request = result.rows[0];
      await db.query(
        `INSERT INTO request_status_history (request_id, old_status, new_status, changed_by)
         VALUES ($1, NULL, 'pending', $2)`,
        [request.id, req.user.id]
      );
      await db.query(
        `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent)
         VALUES ($1, 'request.created', 'exchange_request', $2, $3, $4, $5)`,
        [req.user.id, request.id, JSON.stringify({ requestNumber: request.request_number }), req.ip, req.get("user-agent") || null]
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
    res.status(201).json({ request });
  } catch (error) { next(error); }
});

router.patch("/:id/status", ...writable, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid request id" });
  const nextStatus = req.body?.status;
  const comment = text(req.body?.comment, 2000);
  if (!statuses.has(nextStatus)) return res.status(400).json({ error: "Invalid request status" });
  const fromAccountId = req.body?.fromAccountId;
  const toAccountId = req.body?.toAccountId;
  if (nextStatus === "completed" && (!validId(fromAccountId) || !validId(toAccountId) || fromAccountId === toAccountId)) {
    return res.status(400).json({ error: "Completing a request requires different fromAccountId and toAccountId cash accounts" });
  }
  let db;
  try {
    db = await getPool().connect();
    await db.query("BEGIN");
    const currentResult = await db.query("SELECT * FROM exchange_requests WHERE id = $1 FOR UPDATE", [req.params.id]);
    if (!currentResult.rowCount) { await db.query("ROLLBACK"); return res.status(404).json({ error: "Request not found" }); }
    const current = currentResult.rows[0];
    const oldStatus = current.status;
    const allowed = { pending: ["processing", "cancelled"], processing: ["completed", "cancelled", "pending"], completed: [], cancelled: ["pending"] };
    if (!allowed[oldStatus].includes(nextStatus)) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Cannot change status from " + oldStatus + " to " + nextStatus }); }
    let settlement = null;
    if (nextStatus === "completed") {
      const locked = await db.query("SELECT id, currency, balance, is_active FROM cash_accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [[fromAccountId, toAccountId]]);
      if (locked.rowCount !== 2) { await db.query("ROLLBACK"); return res.status(404).json({ error: "One or both cash accounts were not found" }); }
      const byId = new Map(locked.rows.map((x) => [x.id, x]));
      const incoming = byId.get(fromAccountId);
      const outgoing = byId.get(toAccountId);
      if (!incoming.is_active || !outgoing.is_active) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Cash accounts must be active" }); }
      if (incoming.currency.trim() !== current.from_currency.trim() || outgoing.currency.trim() !== current.to_currency.trim()) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Cash account currencies do not match the exchange request" }); }
      const debit = await db.query("UPDATE cash_accounts SET balance = balance - $1::numeric WHERE id = $2 AND balance >= $1::numeric RETURNING id", [current.to_amount, toAccountId]);
      if (!debit.rowCount) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Insufficient balance in the payout cash account" }); }
      await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [current.from_amount, fromAccountId]);
      const incomingTx = await db.query("INSERT INTO cash_transactions (transaction_type, account_id, request_id, amount, currency, description, created_by) VALUES ('request_settlement', $1, $2, $3, $4, $5, $6) RETURNING id", [fromAccountId, current.id, current.from_amount, current.from_currency, "Заявка #" + current.request_number + ": получено от клиента", req.user.id]);
      const outgoingTx = await db.query("INSERT INTO cash_transactions (transaction_type, account_id, request_id, amount, currency, description, created_by) VALUES ('request_settlement', $1, $2, $3, $4, $5, $6) RETURNING id", [toAccountId, current.id, current.to_amount, current.to_currency, "Заявка #" + current.request_number + ": выдано клиенту", req.user.id]);
      const saved = await db.query("INSERT INTO request_cash_settlements (request_id, incoming_transaction_id, outgoing_transaction_id, settled_by) VALUES ($1, $2, $3, $4) RETURNING *", [current.id, incomingTx.rows[0].id, outgoingTx.rows[0].id, req.user.id]);
      settlement = saved.rows[0];
    }
    const updated = await db.query("UPDATE exchange_requests SET status = $1, updated_at = NOW(), completed_at = CASE WHEN $1 = 'completed' THEN NOW() ELSE NULL END WHERE id = $2 RETURNING *", [nextStatus, req.params.id]);
    await db.query("INSERT INTO request_status_history (request_id, old_status, new_status, comment, changed_by) VALUES ($1, $2, $3, $4, $5)", [req.params.id, oldStatus, nextStatus, comment, req.user.id]);
    await db.query("INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent) VALUES ($1, 'request.status_changed', 'exchange_request', $2, $3, $4, $5)", [req.user.id, req.params.id, JSON.stringify({ oldStatus, newStatus: nextStatus, settlementId: settlement?.id || null }), req.ip, req.get("user-agent") || null]);
    await db.query("COMMIT");
    res.json({ request: updated.rows[0], settlement });
  } catch (error) { if (db) await db.query("ROLLBACK"); next(error); }
  finally { if (db) db.release(); }
});

router.post("/:id/settlement/reverse", ...writable, async (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid request id" });
  const reason = text(req.body?.reason, 1000);
  if (!reason) return res.status(400).json({ error: "A reversal reason is required" });
  let db;
  try {
    db = await getPool().connect();
    await db.query("BEGIN");
    const request = await db.query("SELECT id FROM exchange_requests WHERE id = $1 FOR UPDATE", [req.params.id]);
    if (!request.rowCount) { await db.query("ROLLBACK"); return res.status(404).json({ error: "Request not found" }); }
    const result = await db.query("SELECT * FROM request_cash_settlements WHERE request_id = $1 FOR UPDATE", [req.params.id]);
    if (!result.rowCount || result.rows[0].reversed_at) { await db.query("ROLLBACK"); return res.status(409).json({ error: "No active settlement exists for this request" }); }
    const settlement = result.rows[0];
    const txs = await db.query("SELECT * FROM cash_transactions WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [[settlement.incoming_transaction_id, settlement.outgoing_transaction_id]]);
    if (txs.rowCount !== 2) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Settlement ledger entries are incomplete" }); }
    const byId = new Map(txs.rows.map((x) => [x.id, x]));
    const inc = byId.get(settlement.incoming_transaction_id);
    const out = byId.get(settlement.outgoing_transaction_id);
    const accounts = await db.query("SELECT id FROM cash_accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [[inc.account_id, out.account_id]]);
    if (accounts.rowCount !== 2) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Settlement cash account is missing" }); }
    const debit = await db.query("UPDATE cash_accounts SET balance = balance - $1::numeric WHERE id = $2 AND balance >= $1::numeric RETURNING id", [inc.amount, inc.account_id]);
    if (!debit.rowCount) { await db.query("ROLLBACK"); return res.status(409).json({ error: "Cannot reverse settlement: received funds are no longer available" }); }
    await db.query("UPDATE cash_accounts SET balance = balance + $1::numeric WHERE id = $2", [out.amount, out.account_id]);
    await db.query("INSERT INTO cash_transactions (transaction_type, account_id, request_id, reversal_of_id, amount, currency, description, created_by) VALUES ('reversal', $1, $2, $3, $4, $5, $6, $7)", [inc.account_id, req.params.id, inc.id, inc.amount, inc.currency, reason, req.user.id]);
    await db.query("INSERT INTO cash_transactions (transaction_type, account_id, request_id, reversal_of_id, amount, currency, description, created_by) VALUES ('reversal', $1, $2, $3, $4, $5, $6, $7)", [out.account_id, req.params.id, out.id, out.amount, out.currency, reason, req.user.id]);
    await db.query("UPDATE request_cash_settlements SET reversed_at = NOW(), reversed_by = $1, reversal_reason = $2 WHERE id = $3", [req.user.id, reason, settlement.id]);
    await db.query("INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, details, ip_address, user_agent) VALUES ($1, 'request.settlement_reversed', 'exchange_request', $2, $3, $4, $5)", [req.user.id, req.params.id, JSON.stringify({ reason }), req.ip, req.get("user-agent") || null]);
    await db.query("COMMIT");
    res.status(201).json({ reversed: true, requestId: req.params.id, reason });
  } catch (error) { if (db) await db.query("ROLLBACK"); next(error); }
  finally { if (db) db.release(); }
});
module.exports = router;

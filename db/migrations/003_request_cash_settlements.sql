-- Atomic paired cash settlement records for exchange requests.
BEGIN;

CREATE TABLE IF NOT EXISTS request_cash_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL UNIQUE REFERENCES exchange_requests(id),
  incoming_transaction_id UUID NOT NULL UNIQUE REFERENCES cash_transactions(id),
  outgoing_transaction_id UUID NOT NULL UNIQUE REFERENCES cash_transactions(id),
  settled_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reversed_at TIMESTAMPTZ,
  reversed_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  reversal_reason TEXT
);
CREATE INDEX IF NOT EXISTS request_cash_settlements_active_idx
  ON request_cash_settlements(request_id) WHERE reversed_at IS NULL;

COMMIT;

-- Add an idempotent link from each reversal to its original ledger entry.
BEGIN;

ALTER TABLE cash_transactions
  ADD COLUMN IF NOT EXISTS reversal_of_id UUID
  REFERENCES cash_transactions(id);

CREATE UNIQUE INDEX IF NOT EXISTS cash_transactions_reversal_of_uidx
  ON cash_transactions(reversal_of_id)
  WHERE reversal_of_id IS NOT NULL;

COMMIT;

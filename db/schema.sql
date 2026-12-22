-- BitOK Exchange initial PostgreSQL schema
-- Apply manually after creating a dedicated database. Never commit credentials.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS staff_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(24) NOT NULL CHECK (role IN ('admin', 'cashier', 'operator')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(200) NOT NULL,
  phone VARCHAR(40),
  email VARCHAR(254),
  notes TEXT,
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS clients_phone_idx ON clients(phone);
CREATE INDEX IF NOT EXISTS clients_name_idx ON clients USING gin (to_tsvector('simple', full_name));

CREATE TABLE IF NOT EXISTS exchange_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'cancelled')),
  operation_type VARCHAR(24) NOT NULL CHECK (operation_type IN ('buy', 'sell', 'transfer')),
  from_currency CHAR(4) NOT NULL,
  to_currency CHAR(4) NOT NULL,
  from_amount NUMERIC(20, 8) NOT NULL CHECK (from_amount > 0),
  to_amount NUMERIC(20, 8) NOT NULL CHECK (to_amount >= 0),
  reference_rate NUMERIC(20, 10),
  applied_rate NUMERIC(20, 10),
  commission_amount NUMERIC(20, 8) NOT NULL DEFAULT 0,
  profit_amount NUMERIC(20, 8) NOT NULL DEFAULT 0,
  profit_currency CHAR(4),
  comment TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS exchange_requests_created_at_idx ON exchange_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS exchange_requests_status_idx ON exchange_requests(status);
CREATE INDEX IF NOT EXISTS exchange_requests_client_idx ON exchange_requests(client_id);

CREATE TABLE IF NOT EXISTS cash_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  currency CHAR(4) NOT NULL,
  balance NUMERIC(20, 8) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(name, currency)
);

CREATE TABLE IF NOT EXISTS cash_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_type VARCHAR(20) NOT NULL
    CHECK (transaction_type IN ('income', 'expense', 'transfer', 'request_settlement', 'reversal')),
  account_id UUID NOT NULL REFERENCES cash_accounts(id),
  counterparty_account_id UUID REFERENCES cash_accounts(id),
  request_id UUID REFERENCES exchange_requests(id),
  reversal_of_id UUID UNIQUE REFERENCES cash_transactions(id),
  amount NUMERIC(20, 8) NOT NULL CHECK (amount > 0),
  currency CHAR(4) NOT NULL,
  description TEXT,
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cash_transactions_account_date_idx ON cash_transactions(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cash_transactions_request_idx ON cash_transactions(request_id);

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

CREATE TABLE IF NOT EXISTS staff_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS staff_audit_log_created_at_idx ON staff_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS staff_audit_log_actor_idx ON staff_audit_log(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS exchange_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_currency CHAR(4) NOT NULL,
  quote_currency CHAR(4) NOT NULL,
  buy_rate NUMERIC(20, 10) NOT NULL CHECK (buy_rate > 0),
  sell_rate NUMERIC(20, 10) NOT NULL CHECK (sell_rate > 0),
  source VARCHAR(100),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS exchange_rates_pair_date_idx
  ON exchange_rates(base_currency, quote_currency, effective_at DESC);

CREATE TABLE IF NOT EXISTS staff_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_user_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS staff_sessions_user_idx ON staff_sessions(staff_user_id);
CREATE INDEX IF NOT EXISTS staff_sessions_expiry_idx ON staff_sessions(expires_at);


CREATE TABLE IF NOT EXISTS request_status_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES exchange_requests(id) ON DELETE CASCADE,
  old_status VARCHAR(24),
  new_status VARCHAR(24) NOT NULL CHECK (new_status IN ('pending', 'processing', 'completed', 'cancelled')),
  comment TEXT,
  changed_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS request_status_history_request_idx
  ON request_status_history(request_id, changed_at);

COMMIT;

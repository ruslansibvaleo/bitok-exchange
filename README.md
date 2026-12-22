# BitOK Exchange

BitOK Exchange — cryptocurrency exchange platform and CRM.

## Current architecture

The CRM interface lives in `crm/index.html`. Its demo data is still stored in browser `localStorage` and is not yet connected to the API.

The backend foundation includes Node.js 20+ and Express, PostgreSQL, staff login/logout/current-user endpoints, hashed server-side sessions, bcrypt password hashing, login rate limiting, and server-side role middleware.

The CRM interface is **not yet connected** to this API. Client and exchange-request endpoints are now available, but cash operations, staff administration, automated tests, deployment, and safe data migration are still pending. Do not use the demo interface for real customer or financial records.

## Run the API locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `DATABASE_URL`.
4. Initialize PostgreSQL using the instructions below.
5. Run `npm run dev`.
6. Check `http://localhost:3001/api/health` and `http://localhost:3001/api/health/db`.

## Initialize PostgreSQL

Create an empty PostgreSQL database, then apply the schema:

    psql "$DATABASE_URL" -f db/schema.sql

## Create the first administrator

Set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (12–72 UTF-8 bytes), and optionally `BOOTSTRAP_ADMIN_NAME` in your local `.env` file. Then run:

    npm run create-admin

The script creates an administrator only when no administrator exists and refuses to overwrite an existing account. Remove the bootstrap password from your environment after setup.

## Authentication endpoints

- `POST /api/auth/login` — JSON body `{"email":"...","password":"..."}`; sets an HttpOnly, SameSite=Strict session cookie.
- `POST /api/auth/logout` — revokes the current session.
- `GET /api/auth/me` — returns the authenticated staff profile.
- `GET /api/admin/check` — example admin-only route; returns 401 without a session and 403 for non-admin roles.

Sessions use cryptographically random tokens; only SHA-256 token hashes are stored in PostgreSQL. Passwords are hashed with bcrypt. Login attempts are rate-limited. In production, serve the API over HTTPS so the session cookie is Secure.

## Client and exchange request endpoints

All routes below require a valid staff session cookie unless stated otherwise. Only administrators and operators can create or edit clients and create/change exchange requests. Read access is available to authenticated staff.

- `GET /api/clients?search=&limit=25&offset=0` — search and paginate clients.
- `POST /api/clients` — create a client with `fullName`, optional `phone`, `email`, and `notes`.
- `GET /api/clients/:id` — retrieve a client.
- `PATCH /api/clients/:id` — update selected client fields.
- `GET /api/requests?status=pending&clientId=&limit=25&offset=0` — list and filter requests.
- `POST /api/requests` — create a request with `operationType`, `fromCurrency`, `toCurrency`, `fromAmount`, `toAmount`, and optional `clientId` / `comment`.
- `GET /api/requests/:id` — retrieve a request and its status history.
- `PATCH /api/requests/:id/status` — change status; for completion also send `fromAccountId` (cash account receiving the customer’s `fromCurrency`) and `toAccountId` (cash account paying out `toCurrency`).\n- `POST /api/requests/:id/settlement/reverse` — reverse both settlement legs together using `{"reason":"..."}`.

Request status changes are checked on the server and written together with their history and audit record in a PostgreSQL transaction. Completing a request requires `fromAccountId` and `toAccountId` in the status PATCH body. The API validates account currencies, locks both accounts, checks the payout balance, updates both balances, writes paired ledger entries, status history, and audit data in one PostgreSQL transaction. A settlement can be reversed only as a pair through the dedicated endpoint.

## Cash API

Cash routes require an authenticated session. Account creation and activation changes are admin-only. Cash income, expense, transfer, and reversal actions are available to administrators and cashiers.

- `GET /api/cash/accounts` — list balances.
- `POST /api/cash/accounts` — create an account with `name` and `currency` (admin only).
- `PATCH /api/cash/accounts/:id` — set `isActive` (admin only).
- `GET /api/cash/transactions?accountId=&type=&limit=50&offset=0` — transaction journal.
- `POST /api/cash/transactions` — create `income`, `expense`, or `transfer`; body uses `type`, `accountId`, `amount`, optional `counterpartyAccountId` for transfers, and optional `description`.
- `POST /api/cash/transactions/:id/reverse` — reverse a transaction with a required `reason`.

Balances are changed only inside PostgreSQL transactions after locking the affected accounts in a stable order. Expenses and transfers reject insufficient balances. A transfer must stay within one currency. Reversals are append-only, unique per original transaction, and reject if the required funds are no longer available. Request settlement entries use the `request_settlement` transaction type and cannot be reversed individually; use the paired request settlement reversal endpoint.

Apply the updated schema to create the request settlement ledger table before using automatic settlement:

    psql "$DATABASE_URL" -f db/schema.sql

For an existing database that was initialized before the cash reversal field was added, apply the cash migration once:

    psql "$DATABASE_URL" -f db/migrations/002_cash_reversals.sql\n\nFor an existing database, apply the request settlement migration once:\n\n    psql "$DATABASE_URL" -f db/migrations/003_request_cash_settlements.sql

## Environment variables

See `.env.example` for `PORT`, `NODE_ENV`, `DATABASE_URL`, `DATABASE_SSL`, `DB_POOL_MAX`, `CORS_ORIGINS`, `SESSION_HOURS`, and the `BOOTSTRAP_ADMIN_*` settings.

Keep real credentials in environment variables or the hosting provider's secret manager. Never commit `.env`, database passwords, session secrets, or private keys.

## Next backend milestones

1. Add validated API routes for staff, clients, exchange requests, cash accounts, and transactions.
2. Make cash movements transactional and append-only, with explicit reversals.
3. Add request status history and immutable audit events.
4. Connect the CRM UI to the API and migrate browser demo data safely.
5. Add automated tests and deployment configuration.

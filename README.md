# BitOK Exchange

BitOK Exchange — cryptocurrency exchange platform and CRM.

## Current architecture

The CRM interface lives in `crm/index.html`. Its demo data is still stored in browser `localStorage` and is not yet connected to the API.

The backend foundation includes Node.js 20+ and Express, PostgreSQL, staff login/logout/current-user endpoints, hashed server-side sessions, bcrypt password hashing, login rate limiting, and server-side role middleware.

The CRM interface is **not yet connected** to this API. Data migration and CRUD endpoints are still pending. Do not use the demo interface for real customer or financial records.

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

## Environment variables

See `.env.example` for `PORT`, `NODE_ENV`, `DATABASE_URL`, `DATABASE_SSL`, `DB_POOL_MAX`, `CORS_ORIGINS`, `SESSION_HOURS`, and the `BOOTSTRAP_ADMIN_*` settings.

Keep real credentials in environment variables or the hosting provider's secret manager. Never commit `.env`, database passwords, session secrets, or private keys.

## Next backend milestones

1. Add validated API routes for staff, clients, exchange requests, cash accounts, and transactions.
2. Make cash movements transactional and append-only, with explicit reversals.
3. Add request status history and immutable audit events.
4. Connect the CRM UI to the API and migrate browser demo data safely.
5. Add automated tests and deployment configuration.

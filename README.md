# BitOK Exchange

BitOK Exchange — cryptocurrency exchange platform and CRM.

## Project status

The CRM interface currently lives in `crm/index.html`. Its existing demo data is stored in browser `localStorage`; it is not yet connected to the API.

The backend foundation is being introduced separately:
- Node.js 20+ and Express API;
- PostgreSQL connection pool;
- initial relational schema in `db/schema.sql`;
- health endpoints for the API and database.

The API now includes staff login, hashed server-side sessions in PostgreSQL, logout, current-user lookup, login rate limiting, and server-side role middleware. The CRM interface is **not yet connected** to this API, and data migration is not implemented. Do not use the current demo interface for real customer or financial records.

## Run the API locally

1. Install Node.js 20 or newer.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env` and set your PostgreSQL connection string in `DATABASE_URL`.
4. Start the API:

   ```bash
   npm run dev
   ```

5. Check:
   - `http://localhost:3001/api/health`
   - `http://localhost:3001/api/health/db`

The database health endpoint returns a successful response only when PostgreSQL is reachable. Apply the updated schema before using authentication.

## Create the first administrator

Set these values in your local `.env` file (never in GitHub): `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (12–128 characters), and optionally `BOOTSTRAP_ADMIN_NAME`. Then run:

\`\`\`bash
npm run create-admin
\`\`\`

The script creates an administrator only when no administrator exists and refuses to overwrite an existing account. Remove the bootstrap password from your environment after setup.

## Authentication endpoints

- `POST /api/auth/login` — JSON body `{ "email": "...", "password": "..." }`; sets an HttpOnly, SameSite=Strict session cookie.
- `POST /api/auth/logout` — revokes the current session.
- `GET /api/auth/me` — returns the authenticated staff profile.
- `GET /api/admin/check` — example admin-only route; returns 401 without a session and 403 for non-admin roles.

Sessions are random opaque tokens; only SHA-256 token hashes are stored in PostgreSQL. Passwords are hashed with bcrypt. Login attempts are rate-limited. In production, serve the API over HTTPS so the session cookie is Secure.

## Initialize PostgreSQL

Create an empty PostgreSQL database, then apply the schema:

```bash
psql "$DATABASE_URL" -f db/schema.sql
```

Keep real credentials in environment variables or the hosting provider's secret manager. Never commit `.env`, database passwords, JWT secrets, or private keys.

## Environment variables

See `.env.example` for the supported variables:
- `PORT`
- `NODE_ENV`
- `DATABASE_URL`
- `DATABASE_SSL`
- `DB_POOL_MAX`
- `CORS_ORIGINS`

## Next backend milestones

1. Add secure login, password hashing, session/token lifecycle, and server-side role checks.
2. Add validated API routes for staff, clients, exchange requests, cash accounts, and transactions.
3. Make cash movements transactional and append-only, with explicit reversals.
4. Add request status history and immutable audit events.
5. Connect the CRM UI to the API and migrate browser demo data safely.
6. Add automated tests and deployment configuration.

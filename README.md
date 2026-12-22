# BitOK Exchange

BitOK Exchange — cryptocurrency exchange platform and CRM.

## Project status

The CRM interface currently lives in `crm/index.html`. Its existing demo data is stored in browser `localStorage`; it is not yet connected to the API.

The backend foundation is being introduced separately:
- Node.js 20+ and Express API;
- PostgreSQL connection pool;
- initial relational schema in `db/schema.sql`;
- health endpoints for the API and database.

Authentication, server-side authorization, and migration of CRM data are **not implemented yet**. Do not use the current demo interface for real customer or financial records.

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

The database health endpoint returns a successful response only when PostgreSQL is reachable.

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

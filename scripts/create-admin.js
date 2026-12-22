require("dotenv").config();

const bcrypt = require("bcryptjs");
const { getPool, closeDatabase } = require("../server/db");

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  const fullName = (process.env.BOOTSTRAP_ADMIN_NAME || "BitOK Administrator").trim();

  if (!email || !password) {
    throw new Error("Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD before running this script");
  }
  if (password.length < 12 || password.length > 128) {
    throw new Error("Admin password must contain 12–128 characters");
  }

  const pool = getPool();
  const existing = await pool.query("SELECT id FROM staff_users WHERE email = $1", [email]);
  if (existing.rowCount) {
    throw new Error("A staff account with this email already exists; bootstrap does not modify existing users");
  }

  const admins = await pool.query("SELECT id FROM staff_users WHERE role = 'admin' LIMIT 1");
  if (admins.rowCount) {
    throw new Error("An administrator already exists; use the future admin management workflow");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const result = await pool.query(
    `INSERT INTO staff_users (full_name, email, password_hash, role)
     VALUES ($1, $2, $3, 'admin')
     RETURNING id, full_name, email, role`,
    [fullName, email, passwordHash]
  );
  process.stdout.write(JSON.stringify(result.rows[0], null, 2) + "\n");
}

main()
  .catch((error) => {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });

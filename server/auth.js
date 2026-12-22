const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { getPool } = require("./db");

const COOKIE_NAME = "bitok_session";
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 8);
const TOKEN_BYTES = 32;

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api",
    maxAge: SESSION_HOURS * 60 * 60 * 1000,
  };
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, cookieOptions());
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
}

async function requireAuth(req, res, next) {
  try {
    const token = readCookie(req, COOKIE_NAME);
    if (!token || token.length > 200) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const result = await getPool().query(
      `SELECT u.id, u.full_name, u.email, u.role, s.id AS session_id
       FROM staff_sessions s
       JOIN staff_users u ON u.id = s.staff_user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND u.is_active = TRUE
       LIMIT 1`,
      [hashToken(token)]
    );

    if (!result.rowCount) {
      clearSessionCookie(res);
      return res.status(401).json({ error: "Session expired or invalid" });
    }

    req.user = result.rows[0];
    await getPool().query(
      "UPDATE staff_sessions SET last_seen_at = NOW() WHERE id = $1",
      [req.user.session_id]
    );
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    return next();
  };
}

async function login(req, res, next) {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";

    if (!email || !password || email.length > 254 || password.length > 128) {
      return res.status(400).json({ error: "Enter a valid email and password" });
    }

    const result = await getPool().query(
      "SELECT id, full_name, email, password_hash, role, is_active FROM staff_users WHERE email = $1 LIMIT 1",
      [email]
    );
    const user = result.rows[0];
    const validPassword = user
      ? await bcrypt.compare(password, user.password_hash)
      : await bcrypt.compare(password, "$2a$10$C6UzMDM.H6dfI/f/IKcEe.4Y6nR8j4rYkq4j5gXz4h5J9p6z5y5eK");

    if (!user || !user.is_active || !validPassword) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const rawToken = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
    const tokenHash = hashToken(rawToken);
    const client = await getPool().connect();

    try {
      await client.query("BEGIN");
      await client.query(
        "DELETE FROM staff_sessions WHERE staff_user_id = $1 OR expires_at <= NOW()",
        [user.id]
      );
      await client.query(
        `INSERT INTO staff_sessions (staff_user_id, token_hash, expires_at, ip_address, user_agent)
         VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 hour'), $4, $5)`,
        [user.id, tokenHash, SESSION_HOURS, req.ip, req.get("user-agent") || null]
      );
      await client.query(
        `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, ip_address, user_agent)
         VALUES ($1, 'auth.login', 'staff_user', $1, $2, $3)`,
        [user.id, req.ip, req.get("user-agent") || null]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    setSessionCookie(res, rawToken);
    return res.json({
      user: { id: user.id, fullName: user.full_name, email: user.email, role: user.role },
      expiresIn: SESSION_HOURS * 60 * 60,
    });
  } catch (error) {
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const token = readCookie(req, COOKIE_NAME);
    if (token) {
      await getPool().query("DELETE FROM staff_sessions WHERE token_hash = $1", [hashToken(token)]);
      if (req.user) {
        await getPool().query(
          `INSERT INTO staff_audit_log (actor_id, action, entity_type, entity_id, ip_address, user_agent)
           VALUES ($1, 'auth.logout', 'staff_user', $1, $2, $3)`,
          [req.user.id, req.ip, req.get("user-agent") || null]
        );
      }
    }
    clearSessionCookie(res);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  COOKIE_NAME,
  login,
  logout,
  requireAuth,
  requireRole,
  setSessionCookie,
  clearSessionCookie,
};

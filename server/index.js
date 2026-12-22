require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { checkDatabase, closeDatabase } = require("./db");
const authRoutes = require("./routes/auth");
const clientRoutes = require("./routes/clients");
const requestRoutes = require("./routes/requests");
const cashRoutes = require("./routes/cash");
const { requireAuth, requireRole } = require("./auth");

const app = express();
const port = Number(process.env.PORT || 3001);
const allowedOrigins = (process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:5500")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS"));
  },
  credentials: true,
}));
app.use(express.json({ limit: "100kb" }));
app.use("/api/auth", authRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/requests", requestRoutes);
app.use("/api/cash", cashRoutes);

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "bitok-api",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/health/db", async (_req, res) => {
  try {
    const database = await checkDatabase();
    res.json({ status: "ok", database: "connected", databaseTime: database.database_time });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    res.status(503).json({
      status: "error",
      database: "unavailable",
      message: process.env.NODE_ENV === "production"
        ? "Database connection is unavailable"
        : error.message,
    });
  }
});

app.get("/api/admin/check", requireAuth, requireRole("admin"), (_req, res) => {
  res.json({ status: "ok", access: "admin" });
});

app.use((error, _req, res, _next) => {
  if (error.message === "Origin is not allowed by CORS") {
    return res.status(403).json({ error: "Origin is not allowed" });
  }
  console.error("Unhandled API error:", error.message);
  return res.status(500).json({ error: "Internal server error" });
});

const server = app.listen(port, () => {
  console.log(`BitOK API listening on port ${port}`);
});

async function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    try {
      await closeDatabase();
      process.exit(0);
    } catch (error) {
      console.error("Shutdown error:", error.message);
      process.exit(1);
    }
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

module.exports = app;

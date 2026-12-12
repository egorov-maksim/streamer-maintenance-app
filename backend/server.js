
// server.js
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const { initDb, createBackup } = require("./db");
const { startBackupScheduler } = require("./backupScheduler");
const { createSessionStore } = require("./sessionStore");
const {
  createAuthMiddleware,
  superUserOnly,
  adminOrAbove,
} = require("./middleware/auth");
const { createAuthRouter } = require("./routes/auth");
const { createBackupsRouter } = require("./routes/backups");
const { createConfigRouter } = require("./routes/config");
const { createProjectsRouter } = require("./routes/projects");
const { createStreamerTypesRouter } = require("./routes/streamerTypes");
const { createScueUnitsRouter } = require("./routes/scueUnits");
const { createEventsRouter } = require("./routes/events");
const { createStatsRouter } = require("./routes/stats");
const { createNoiseRouter } = require("./routes/noise");
const { createUsersRouter } = require("./routes/users");
const { createEbCleaningsRouter } = require("./routes/ebCleanings");
const { createOverviewRouter } = require("./routes/overview");
const { ensureUsersSeeded } = require("./userStore");
const { createBuildIdProvider } = require("./utils/buildId");

const app = express();
const PORT = process.env.PORT || 3000;
initDb(async () => {
  // First start with an empty users table: copy the accounts from AUTH_USERS.
  try {
    await ensureUsersSeeded();
  } catch (err) {
    console.error("[auth] Could not prepare user accounts:", err);
  }
  // Only now take the startup backup: it checkpoints the database, which is refused
  // while migrations or the user import are still writing.
  if (process.env.NODE_ENV !== "test") {
    startBackupScheduler(createBackup);
  }
});

const sessionStore = createSessionStore();
const authMiddleware = createAuthMiddleware(sessionStore);

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'", 
        "https://cdnjs.cloudflare.com"  // Allow jsPDF CDN
      ],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
}));

const allowed = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim());
if (process.env.PORT === "3001" && !allowed.includes("http://localhost:3001")) {
  allowed.push("http://localhost:3001");
}

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowed.includes(origin)) cb(null, true);
      else cb(new Error("Not allowed by CORS"));
    },
  })
);

// Bulk CSV import sends JSON much larger than the raw file (default limit is 100kb).
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "10mb" }));
// serve frontend
// Public build id so open pages can notice a new release (no auth, no other data).
const publicDir = path.join(__dirname, "..", "public");
const getBuildId = createBuildIdProvider(publicDir, require("../package.json").version);
app.get("/api/version", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ build: getBuildId() });
});
// Every HTML/JS/CSS response goes out with this so intermediate caches revalidate.
const NO_CACHE = "no-cache";
const sendPage = (res, file) =>
  res.sendFile(path.join(publicDir, file), { headers: { "Cache-Control": NO_CACHE } });
// no-cache = caches may store but must revalidate (ETag/Last-Modified still give 304s)
app.use(
  express.static(publicDir, {
    setHeaders: (res) => res.setHeader("Cache-Control", NO_CACHE),
  })
);

// dedicated config page
app.get("/config", (_req, res) => {
  sendPage(res, "config.html");
});

// dedicated stats page
app.get("/stats", (_req, res) => {
  sendPage(res, "stats.html");
});

// dedicated planning page
app.get("/planning", (_req, res) => {
  sendPage(res, "planning.html");
});

// dedicated overview page (supervisor landing; data is protected by the API)
app.get("/overview", (_req, res) => {
  sendPage(res, "overview.html");
});

// dedicated help page
app.get("/help", (_req, res) => {
  sendPage(res, "help.html");
});

// Mount route modules
const authRouter = createAuthRouter(sessionStore, authMiddleware);
const backupsRouter = createBackupsRouter(authMiddleware, superUserOnly, sessionStore);
const configRouter = createConfigRouter(authMiddleware, superUserOnly);
const projectsRouter = createProjectsRouter(authMiddleware, superUserOnly);
const streamerTypesRouter = createStreamerTypesRouter(authMiddleware, superUserOnly);
const scueUnitsRouter = createScueUnitsRouter(authMiddleware, superUserOnly);
const eventsRouter = createEventsRouter(authMiddleware, adminOrAbove, superUserOnly);
const statsRouter = createStatsRouter(authMiddleware);
const noiseRouter = createNoiseRouter(authMiddleware, adminOrAbove);
const usersRouter = createUsersRouter(authMiddleware, superUserOnly, sessionStore);
const ebCleaningsRouter = createEbCleaningsRouter(authMiddleware, adminOrAbove);
const overviewRouter = createOverviewRouter(authMiddleware);

app.use("/", authRouter);
app.use("/", backupsRouter);
app.use("/", configRouter);
app.use("/", projectsRouter);
app.use("/", streamerTypesRouter);
app.use("/", scueUnitsRouter);
app.use("/", eventsRouter);
app.use("/", statsRouter);
app.use("/", noiseRouter);
app.use("/", usersRouter);
app.use("/", ebCleaningsRouter);
app.use("/", overviewRouter);

// fallback
app.get("*", (_req, res) => {
  sendPage(res, "index.html");
});

// Only start server when run directly (not when required for tests)
if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = { app };


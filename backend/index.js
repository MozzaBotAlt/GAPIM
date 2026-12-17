console.info(` Copyright (C) 2026 GAPI< by MozzaBot - This program is controlled software: you can redistribute it and/or modify
    it under the permission of the owner (MozzaBot) with terms from the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
`);

import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { createRequire } from "node:module";
import apiRouter from "./routes/api.js";
import getPool, { initializeDatabase, saveIncomingRequest } from "./database.js";
import { createInfositemrsmRouter } from "./infositemrsm/routes.js";
import { createQrAGRouter, initializeQrAGDatabase } from "./qrag/index.js";
import { createCorsOptions } from "./cors2.js";
import { createGradeThresholdRouter } from "./MyPNGCalculator/router.js";
import { createMosqueSiteConfigRouter } from "./mosqueinfosite/router.js";
import { createMosqueTenantRouter } from "./mosqueinfosite/tenants.js";
import { createMrsmComplaintsRouter } from "./mrsmcomplaints/index.js";
import lvmRouter from "./lvm/router.js";
import { socialCors, socialImageDirectory, socialPostsRouter } from "./mw/router.js";

//Google
import { ga4RequestMiddleware, getGaClientId } from "./ga4.js";

import {
  verifyFirebaseToken,
  logServerActivity,
  getRecentServerLogs,
  sendPushNotification,
  trackServerAnalytics,
} from "./firebase.js";

//Constants
const require = createRequire(import.meta.url);
const paywall = require("./paywall/index.js");
const app = express();
const PORT = process.env.PORT || 8080;
const baseurl = process.env.APP_URL;
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 1);
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: "Too many requests from this IP, please try again after a minute",
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
});

//App settings
app.set("trust proxy", process.env.NODE_ENV === "production" ? trustProxyHops : false);
app.disable("x-powered-by"); //Disabling fingerprinting

async function setup() {
  console.log("Running startup script...");
  await initializeDatabase();
  await initializeQrAGDatabase();
  console.log("Database initialization completed.");
  console.log("Running additional startup tasks if any...");
}
setup().then(() => {
  console.log("Startup script completed successfully.");
}).catch((error) => {
  console.error("Error running startup script:", error);
});

//Keep the tenant API limited to the configured signage frontend origins.
app.use(
  cors((request, callback) => {
    if (request.path.replace(/\/+$/, "").startsWith("/mrsmcomplaints/api/")) {
      const origin = request.get("origin");
      const allowedOrigins = new Set([
        "https://sk-mrsm.vercel.app",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        ...(process.env.MRSM_COMPLAINT_FRONTEND_ORIGINS || "")
          .split(",")
          .map((item) => item.trim().replace(/\/+$/, ""))
          .filter(Boolean),
      ]);
      const normalizedOrigin = origin?.replace(/\/+$/, "");
      callback(null, {
        origin: normalizedOrigin && allowedOrigins.has(normalizedOrigin) ? origin : false,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
          "Authorization",
          "Content-Type",
          "Accept",
          "Idempotency-Key",
          "X-Idempotency-Key",
        ],
      });
      return;
    }
    if (request.path.replace(/\/+$/, "").startsWith("/mosqueinfosite/api/")) {
      const origin = request.get("origin");
      const allowedOrigins = new Set((process.env.MOSQUE_FRONTEND_ORIGINS || "")
        .split(",").map((item) => item.trim().replace(/\/+$/, "")).filter(Boolean));
      callback(null, {
        origin: origin && allowedOrigins.has(origin.replace(/\/+$/, "")) ? origin : false,
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: ["Authorization", "Content-Type", "Accept"],
      });
      return;
    }
    if (request.path.replace(/\/+$/, "").startsWith("/infositemrsm/api/")) {
      const origin = request.get("origin");
      const allowedOrigins = new Set([
        "https://infositemrsm.vercel.app",
        ...(process.env.FRONTEND_ORIGINS || "")
        .split(",")
        .map((item) => item.trim().replace(/\/+$/, ""))
        .filter(Boolean),
      ]);
      const normalizedOrigin = origin?.replace(/\/+$/, "");
      callback(null, {
        origin: normalizedOrigin && allowedOrigins.has(normalizedOrigin) ? origin : false,
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: [
          "Authorization",
          "Content-Type",
          "Accept",
          "X-Requested-With",
          "X-Admin-Token",
          "X-Client-Token",
          "X-User-Token",
          "X-Session-Token",
          "X-API-Key",
          "X-Access-Token",
        ],
        preflightContinue: false,
      });
      return;
    }

    callback(null, createCorsOptions());
  }),
);

app.use(limiter); //Apply rate limiter to all requests
app.use(helmet()); //Apply helmet
app.use("/api/site-config", express.json({ limit: "64kb", strict: true }));
app.use("/mosqueinfosite/api", express.json({ limit: "64kb", strict: true }));
app.use(express.json()); //Parse JSON bodies
app.use(express.urlencoded({ extended: false }));
app.use(ga4RequestMiddleware);

// Protected routes using Firebase Auth, Firestore, FCM, and GA4.
app.post("/api/activity", verifyFirebaseToken, async (req, res) => {
  const { action, fcmToken, clientId } = req.body || {};
  const uid = req.firebaseUser.uid;
  const normalizedAction = action || "api_action";

  const logId = await logServerActivity({
    uid,
    action: normalizedAction,
    metadata: { ip: req.ip },
  });

  if (fcmToken) {
    await sendPushNotification({
      fcmToken,
      title: "Activity Recorded",
      body: `Action "${normalizedAction}" logged on server.`,
    });
  }

  void trackServerAnalytics(
    "backend_firebase_activity",
    { action: normalizedAction },
    clientId || getGaClientId(req),
  );

  res.json({ ok: true, logId, uid });
});

app.get("/api/activity", verifyFirebaseToken, async (_req, res) => {
  const logs = await getRecentServerLogs(15);
  res.json({ logs });
});

//version check
const DEPLOYMENT_ID = process.env.VERCEL_DEPLOYMENT_ID || "v1";

app.get("/api/version", function (req, res) {
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  res.status(200).json({ version: DEPLOYMENT_ID });
});

//Request Handlers
app.use(paywall);

app.use((req, res, next) => {
  const isInfoSiteRequest = req.path.startsWith("/infositemrsm/api/") ||
    req.path.startsWith("/mosqueinfosite/api/") ||
    req.path.startsWith("/mrsmcomplaints/api/");
  if (!isInfoSiteRequest) {
    console.log(`Client's IP: ${req.ip}`);
  }
  next();
});

app.use((req, res, next) => {
  const isQrAGRequest =
    req.path === "/api/artworks" || req.path.startsWith("/api/artworks/");
  const isInfoSiteRequest = req.path.startsWith("/infositemrsm/api/") ||
    req.path.startsWith("/mosqueinfosite/api/") ||
    req.path.startsWith("/mrsmcomplaints/api/");
  if (req.method === "PUT" && !isQrAGRequest && !isInfoSiteRequest) {
    void saveIncomingRequest(req).catch((error) => {
      console.warn("Could not persist PUT request payload:", error.message);
    });
  }
  next();
});

//Get Requests
app.get("/ip", (request, response) => {
  response.status(201).send(request.ip);
  console.log(`IP endpoint accessed from IP: ${request.ip}`);
});

app.get("/", (req, res) => {
  res.status(200).send("Server OK");
  console.log(`Root endpoint accessed from IP: ${req.ip}`);
});

app.get("/health", async (_req, res) => {
  try {
    await getPool().query("SELECT 1");
    res.status(200).json({ status: "ok" });
  } catch (error) {
    console.error("Health check could not reach PostgreSQL", error);
    res.status(503).json({ status: "error", error: "Database unavailable." });
  }
});

// Use API router
app.use("/api/artworks", createQrAGRouter());
app.use("/api/grade-thresholds", createGradeThresholdRouter({ pool: getPool() }));
app.use("/api/site-config", createMosqueSiteConfigRouter());
app.use("/infositemrsm/api", createInfositemrsmRouter());
app.use("/mosqueinfosite/api", createMosqueTenantRouter({ pool: getPool() }));
app.use("/mrsmcomplaints/api", createMrsmComplaintsRouter({ pool: getPool() }));
app.use("/api", socialCors, socialPostsRouter);
app.use(
  "/uploads/social",
  socialCors,
  express.static(socialImageDirectory, { maxAge: "1y", immutable: true }),
);
app.use("/api", apiRouter);
app.use("/lvm", lvmRouter);

app.post("/github/webhooks/", express.json({ type: "application/json" }), (request, response) => {
  response.status(202).send("Accepted");
  const githubEvent = request.headers["x-github-event"];

  if (githubEvent === "issues") {
    const data = request.body;
    const action = data.action;
    if (action === "opened") {
      console.log(`An issue was opened with this title: ${data.issue.title}`);
    } else if (action === "closed") {
      console.log(`An issue was closed by ${data.issue.user.login}`);
    } else {
      console.log(`Unhandled action for the issue event: ${action}`);
    }
  } else if (githubEvent === "ping") {
    console.log("GitHub sent the ping event");
  } else {
    console.log(`Unhandled event: ${githubEvent}`);
  }
});

//Similar endpoint redirect
app.get("/date", (req, res) => {
  res.redirect(`${baseurl || `http://localhost:${PORT}`}/api/date`);
});

app.get("/dev", (req, res) => {
  res.redirect(`${baseurl || `http://localhost:${PORT}`}/api/dev`);
});

app.use((req, res) => {
  console.warn(`404 Not Found: ${req.originalUrl}`);
  res.status(404).json({ error: "not_found" });
});

app.use((error, req, res, next) => {
  console.error("Unhandled request error:", error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "internal_server_error" });
});

const databaseReady = await initializeDatabase();
if (!databaseReady) {
  throw new Error("Database initialization did not complete; refusing to start.");
}
console.info("Database tables are ready.");
await initializeQrAGDatabase();
console.info("QRAG database tables are ready.");

app.listen(PORT, '0.0.0.0', async () => {
  console.info(`Server is running on ${baseurl || `http://localhost:${PORT}`}`);
  await setup();
  try {
    await fetch(`${baseurl || `http://localhost:${PORT}`}/api/date`);
    console.info("Fetched date endpoint successfully.");
    const dateResponse = await fetch(`${baseurl || `http://localhost:${PORT}`}/api/date`);
    const dateData = await dateResponse.json();
    console.info("Date:", dateData);
  } catch (error) {
    console.warn("Could not fetch date endpoint during startup:", error.message);
  }
});
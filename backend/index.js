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
import { registerInfositemrsmRoutes } from "./infositemrsm/lgk/script.js";
import getPool, { initializeDatabase, saveIncomingRequest } from "./database.js";
import { createQrAGRouter, initializeQrAGDatabase } from "./qrag/index.js";
import { createCorsOptions } from "./cors.js";
import { createGradeThresholdRouter } from "./MyPNGCalculator/router.js";
import { createMosqueSiteConfigRouter } from "./mosqueinfosite/router.js";
import lvmRouter from "./lvm/router.js";
import { socialCors, socialImageDirectory, socialPostsRouter } from "./mw/router.js";

//Google
// 1. Create and inject the async GTM script tag
// Example Node.js backend sending an event directly to GA4
const MEASUREMENT_ID = "G-9GXC70KSWL"; // Your GA4 Measurement ID (not GTM-...)
const API_SECRET = "A_AN6OCLQ-yxLWhiU25YwA";

await fetch(
  `https://www.google-analytics.com/mp/collect?measurement_id=${MEASUREMENT_ID}&api_secret=${API_SECRET}`,
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      events: [
        {
          name: 'server_webhook_completed',
          params: { source: 'backend_worker' },
        },
      ],
    }),
  }
);


//Firebase
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCkdTctm6toh8IjUKSrsjQy-DrogwY8A0c",
  authDomain: "gapim2-9a3ba.firebaseapp.com",
  projectId: "gapim2-9a3ba",
  storageBucket: "gapim2-9a3ba.firebasestorage.app",
  messagingSenderId: "800961151917",
  appId: "1:800961151917:web:025fc56431547fc9175724",
  measurementId: "G-KSCVMQP161"
};

// Initialize Firebase
const firebase = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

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

//Allow cross-origin requests from any site.
app.use(cors(createCorsOptions()));

app.use(limiter); //Apply rate limiter to all requests
app.use(helmet()); //Apply helmet
app.use("/api/site-config", express.json({ limit: "64kb", strict: true }));
app.use(express.json()); //Parse JSON bodies
app.use(express.urlencoded({ extended: false }));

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
//app.use(paywall);

app.use((req, res, next) => {
  console.log(`Client's IP: ${req.ip}`);
  next();
});

app.use((req, res, next) => {
  const isQrAGRequest =
    req.path === "/api/artworks" || req.path.startsWith("/api/artworks/");
  if (req.method === "PUT" && !isQrAGRequest) {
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
app.use("/api", socialCors, socialPostsRouter);
app.use(
  "/uploads/social",
  socialCors,
  express.static(socialImageDirectory, { maxAge: "1y", immutable: true }),
);
app.use("/api", apiRouter);
registerInfositemrsmRoutes(app);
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

app.listen(PORT, '0.0.0.0', () => {
  console.info(`Server is running on ${baseurl || `http://localhost:${PORT}`}`);
});

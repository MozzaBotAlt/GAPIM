import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import express from "express";
import { createCorsOptions } from "./cors.js";

export function configureSecurity(app, { createStore } = {}) {
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());

  const corsOptions = createCorsOptions();
  app.use(cors({ ...corsOptions, preflightContinue: true }));
  const limiter = (name, windowMs, limit) => rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    ...(createStore ? { store: createStore(name) } : {}),
  });
  app.use(limiter("global", 60_000, 100));
  app.use((req, res, next) => {
    const origin = req.get("Origin");
    if (origin && !corsOptions.origin.includes(origin)) {
      return res.status(403).json({ error: "origin_not_allowed" });
    }
    return next();
  });
  app.use((req, res, next) => {
    if (req.method === "OPTIONS" && req.get("Access-Control-Request-Method")) {
      return res.sendStatus(204);
    }
    return next();
  });
  const authLimiter = limiter("auth", 15 * 60_000, 10);
  app.use((req, res, next) => {
    const isAuthPath = /^\/(?:api\/qrag\/admin\/(?:session|password)|(?:infositemrsm|mosqueinfosite)\/api\/(?:manager\/|admin\/)?auth-code|mrsmcomplaints\/api\/auth(?:\/|$))/i.test(req.path);
    if (isAuthPath && ["POST", "PUT", "PATCH"].includes(req.method)) {
      return authLimiter(req, res, next);
    }
    return next();
  });

  let activeUploads = 0;
  app.use((req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    if (activeUploads >= 2) return res.status(503).json({ error: "upload_capacity_exceeded" });
    activeUploads += 1;
    res.once("close", () => { activeUploads -= 1; });
    return next();
  });
  app.use(["/api/site-config", "/mosqueinfosite/api"], express.json({ limit: "64kb" }));
  app.use(express.json({ limit: "20kb" }));
  app.use(express.urlencoded({ extended: true, limit: "20kb", parameterLimit: 100 }));
}

export function handleRequestError(error, req, res, next) {
  console.error("Unhandled request error:", error.message);
  if (res.headersSent) return next(error);
  if (error.type === "entity.too.large") return res.status(413).json({ error: "payload_too_large" });
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "invalid_body" });
  return res.status(500).json({ error: "internal_server_error" });
}

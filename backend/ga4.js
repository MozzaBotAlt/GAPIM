import crypto from "node:crypto";

const MEASUREMENT_ID = process.env.GA4_MEASUREMENT_ID;
const API_SECRET = process.env.GA4_API_SECRET;
const ENDPOINT =
  process.env.GA4_DEBUG === "true"
    ? "https://www.google-analytics.com/debug/mp/collect"
    : "https://www.google-analytics.com/mp/collect";
let missingConfigurationReported = false;

export function getGaClientId(req) {
  const provided =
    req?.body?.client_id ||
    req?.query?.client_id ||
    req?.get?.("x-ga-client-id");

  if (provided && String(provided).trim()) {
    return String(provided).trim();
  }

  const seed = `${req?.ip || "server"}|${req?.get?.("user-agent") || "express"}`;
  const hex = crypto
    .createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, 12);
  return `999.${parseInt(hex, 16)}`;
}

export async function trackGa4Event(name, params = {}, options = {}) {
  if (!MEASUREMENT_ID || !API_SECRET) {
    if (!missingConfigurationReported) {
      console.warn("GA4 tracking is disabled until GA4_MEASUREMENT_ID and GA4_API_SECRET are configured.");
      missingConfigurationReported = true;
    }
    return;
  }

  const clientId = options.clientId || "999.0000000000";
  const url = `${ENDPOINT}?measurement_id=${encodeURIComponent(
    MEASUREMENT_ID,
  )}&api_secret=${encodeURIComponent(API_SECRET)}`;

  const payload = {
    client_id: String(clientId),
    events: [
      {
        name,
        params: {
          ...params,
          ...(options.sessionId
            ? { session_id: String(options.sessionId) }
            : {}),
          engagement_time_msec: params.engagement_time_msec ?? 100,
        },
      },
    ],
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.error(
        "[GA4 Tracking Error] Measurement Protocol returned HTTP",
        res.status,
      );
    }
    if (process.env.GA4_DEBUG === "true") {
      console.log("[GA4 Debug]", await res.text());
    }
  } catch (error) {
    console.error("[GA4 Tracking Error]", error.message);
  }
}

// Optional: drop into an existing Express app to log completed requests
export function ga4RequestMiddleware(req, res, next) {
  const startedAt = Date.now();

  res.on("finish", () => {
    if (req.path === "/health") return;

    void trackGa4Event(
      "backend_api_request",
      {
        method: req.method,
        path: req.route?.path || req.path,
        status: res.statusCode,
        duration_ms: Date.now() - startedAt,
      },
      {
        clientId: getGaClientId(req),
        sessionId: req.body?.session_id || req.get("x-ga-session-id"),
      },
    );
  });

  next();
}

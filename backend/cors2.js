const ALLOWED_ORIGINS = [
  "https://mozzabot.vercel.app/",
  "https://lvm-psi.vercel.app/",
  "http://localhost/",
  "https://infositemrsm.vercel.app/",
  "https://contact-mozzabot.vercel.app/",
  "https://afcs-emaz.vercel.app/",
  "https://qrag.vercel.app/",
  "https://my-png-calc.vercel.app/",
  "http://localhost:8080",
  "https://sa-mrsm.vercel.app/",
  "*"
];

export function createCorsOptions() {
  const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, "");
  const configuredOrigins = [
    ...ALLOWED_ORIGINS,
    ...(process.env.FRONTEND_ORIGINS || "").split(","),
  ]
    .map((origin) => normalizeOrigin(origin))
    .filter(Boolean);
  const allowedOrigins = new Set(configuredOrigins);

  return {
    origin(requestOrigin, callback) {
      // Allow requests without an Origin header (such as curl, Postman, or server-to-server calls)
      if (!requestOrigin) {
        return callback(null, true);
      }

      const normalizedRequestOrigin = normalizeOrigin(requestOrigin);

      if (allowedOrigins.has(normalizedRequestOrigin)) {
        return callback(null, true);
      }

      return callback(
        new Error(`Origin not allowed by CORS: ${requestOrigin}`),
      );
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Accept",
      "X-Requested-With",
      "X-Admin-Token",
      "X-Client-Token",
      "X-User-Token",
      "X-Session-Token",
      "X-API-Key",
      "X-Access-Token",
      "Control-Allow-Origin",
      "Access-Control-Allow-Origin"
    ],
  };
}

export function createCorsOptions(allowedOrigins = process.env.ALLOWED_ORIGINS || "") {
  const origins = allowedOrigins.split(",").map((origin) => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`Invalid ALLOWED_ORIGINS entry: ${origin}`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin) {
      throw new Error(`ALLOWED_ORIGINS must contain exact origins: ${origin}`);
    }
  }
  return {
    origin: origins,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  };
}

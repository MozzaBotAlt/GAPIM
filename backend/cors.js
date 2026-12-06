import { readFileSync } from "node:fs";

export function readAllowedOrigins() {
  return readFileSync(new URL("./allowedlist.txt", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((origin) => origin.trim())
    .filter((origin) => origin && !origin.startsWith("#"));
}

export function isOriginAllowed(origin, allowedOrigins) {
  return !origin || allowedOrigins.includes(origin);
}

export function createCorsOptions(allowedOrigins) {
  return {
    origin: (origin, callback) => callback(null, isOriginAllowed(origin, allowedOrigins)),
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-Admin-Token"],
  };
}

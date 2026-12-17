import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

const defaultConfigPath = resolve(dirname(fileURLToPath(import.meta.url)), "site-config.json");

export function isSiteConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const isString = (item) => typeof item === "string";

  return isString(value.mosqueName)
    && isString(value.mosqueSubtitle)
    && isString(value.location)
    && isString(value.timeZone)
    && isString(value.prayerZone)
    && typeof value.useOfficialPrayerTimes === "boolean"
    && isString(value.locale)
    && isString(value.hijriLocale)
    && Array.isArray(value.prayers)
    && value.prayers.length > 0
    && value.prayers.every((item) => item && isString(item.name) && isString(item.time) && isString(item.iqamah))
    && Array.isArray(value.imams)
    && value.imams.every((item) => item && isString(item.prayer) && isString(item.imam))
    && Array.isArray(value.announcements)
    && value.announcements.every(isString)
    && Array.isArray(value.slides)
    && value.slides.length > 0
    && value.slides.every((item) => (
      item && isString(item.eyebrow) && isString(item.title) && isString(item.text) && isString(item.image)
    ));
}

function isAuthorized(request, token) {
  const authorization = request.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !supplied) return false;

  const expectedBytes = Buffer.from(token);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length
    && timingSafeEqual(expectedBytes, suppliedBytes);
}

async function saveConfig(configPath, config) {
  await mkdir(dirname(configPath), { recursive: true });
  const temporaryPath = `${configPath}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx" });
    await rename(temporaryPath, configPath);
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") {
        console.warn("Could not remove temporary mosque settings file:", cleanupError.message);
      }
    }
    throw error;
  }
}

export function createMosqueSiteConfigRouter({
  token = process.env.MOSQUE_BACKEND_TOKEN,
  configPath = process.env.MOSQUE_CONFIG_FILE
    ? resolve(process.env.MOSQUE_CONFIG_FILE)
    : defaultConfigPath,
} = {}) {
  const router = express.Router();
  router.use((request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  router.use((request, response, next) => {
    if (!token) {
      response.status(503).json({ error: "Mosque settings authorization is not configured" });
      return;
    }
    if (!isAuthorized(request, token)) {
      response.status(401).json({ error: "Backend authorization required" });
      return;
    }
    next();
  });

  router.route("/")
    .get(async (_request, response, next) => {
      try {
        const config = JSON.parse(await readFile(configPath, "utf8"));
        if (!isSiteConfig(config)) {
          response.status(500).json({ error: "Stored settings do not match the mosque site config" });
          return;
        }
        response.json(config);
      } catch (error) {
        next(error);
      }
    })
    .put(async (request, response, next) => {
      if (!isSiteConfig(request.body)) {
        response.status(400).json({ error: "Invalid site settings" });
        return;
      }

      try {
        await saveConfig(configPath, request.body);
        response.json({ saved: true });
      } catch (error) {
        next(error);
      }
    });

  return router;
}

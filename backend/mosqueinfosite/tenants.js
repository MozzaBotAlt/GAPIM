import { readFileSync } from "node:fs";
import { createInfositemrsmRouter } from "../infositemrsm/routes.js";
import { createTokenService } from "../infositemrsm/backend/lib/tenant-auth.js";
import { isSiteConfig } from "./router.js";

const defaultFeed = JSON.parse(readFileSync(new URL("./site-config.json", import.meta.url), "utf8"));

export function createScopedPool(pool) {
  return {
    async connect() {
      if (!pool) throw new Error("Mosque tenant database is not configured.");
      const client = await pool.connect();
      return {
        async query(sql, values) {
          const result = await client.query(sql, values);
          if (sql === "BEGIN") await client.query("SET LOCAL search_path TO mosqueinfosite");
          return result;
        },
        release() { client.release(); },
      };
    },
    async query(sql, values) {
      const client = await this.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(sql, values);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Mosque tenant transaction rollback failed.", rollbackError);
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export async function initializeMosqueTenants(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA IF NOT EXISTS mosqueinfosite");
    await client.query("SET LOCAL search_path TO mosqueinfosite");
    await client.query(readFileSync(new URL("../infositemrsm/backend/db/migrations/001_tenant_schema.sql", import.meta.url), "utf8"));
    await client.query(readFileSync(new URL("../infositemrsm/backend/db/migrations/002_control_plane.sql", import.meta.url), "utf8"));
    await client.query(readFileSync(new URL("./token-versions.sql", import.meta.url), "utf8"));
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Mosque schema migration rollback failed.", rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

function isValidMosqueFeed(value) {
  if (!isSiteConfig(value) || !/^[A-Z]{3}\d{2}$/.test(value.prayerZone)) return false;
  const validTime = (time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (!value.prayers.every((prayer) => validTime(prayer.time) && (prayer.iqamah === "—" || validTime(prayer.iqamah)))) return false;
  try {
    new Intl.DateTimeFormat(value.locale, { timeZone: value.timeZone }).format();
    new Intl.DateTimeFormat(value.hijriLocale, { timeZone: value.timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

export function createMosqueTenantRouter({ pool }) {
  return createInfositemrsmRouter({
    pool: createScopedPool(pool),
    auth: createTokenService("mosqueinfosite"),
    defaultFeed,
    validateFeed: isValidMosqueFeed,
    origins: { defaults: [], environment: "MOSQUE_FRONTEND_ORIGINS" },
  });
}

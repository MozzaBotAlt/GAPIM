import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required.');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 10000
});

if (process.env.VERCEL) {
  attachDatabasePool(pool);
}

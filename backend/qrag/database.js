import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createDedicatedPool } from '../database.js'

const schemaFile = fileURLToPath(new URL('./schema.sql', import.meta.url))
let pool = null

export function getQrAGPool() {
  if (!pool) {
    pool = createDedicatedPool(3)
  }
  return pool
}

export async function initializeQrAGDatabase(database = getQrAGPool()) {
  if (!database) {
    throw new Error('QRAG database connection is unavailable.')
  }

  const client = await database.connect()
  try {
    await client.query('BEGIN')
    await client.query(readFileSync(schemaFile, 'utf8'))
    await client.query('COMMIT')
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      console.error('QRAG schema rollback failed', rollbackError)
    }
    throw error
  } finally {
    client.release()
  }
}

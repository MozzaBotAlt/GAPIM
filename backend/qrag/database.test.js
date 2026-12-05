import assert from 'node:assert/strict'
import { test } from 'node:test'
import getPool, { createDedicatedPool } from '../database.js'
import { getQrAGPool, initializeQrAGDatabase } from './database.js'

test('QRAG reuses a dedicated pool separate from the shared backend pool', async () => {
  const originalEnvironment = Object.fromEntries(
    ['DATABASE_URL', 'NEON_DATABASE_URL', 'PG_CONNECTION_STRING', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']
      .map((key) => [key, process.env[key]]),
  )

  process.env.DATABASE_URL = ''
  process.env.NEON_DATABASE_URL = ''
  process.env.PG_CONNECTION_STRING = ''
  process.env.PGHOST = '127.0.0.1'
  process.env.PGDATABASE = 'qrag_test'
  process.env.PGUSER = 'qrag_test'
  process.env.PGPASSWORD = 'not-a-real-password'

  let sharedPool
  let dedicatedPool

  try {
    sharedPool = getPool()
    dedicatedPool = getQrAGPool()

    assert.ok(sharedPool)
    assert.ok(dedicatedPool)
    assert.notStrictEqual(dedicatedPool, sharedPool)
    assert.strictEqual(getQrAGPool(), dedicatedPool)
    assert.equal(dedicatedPool.options.max, 3)
  } finally {
    await Promise.all([sharedPool?.end(), dedicatedPool?.end()])
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('QRAG schema initialization runs transactionally on the provided pool', async () => {
  const statements = []
  let released = false
  const database = {
    async connect() {
      return {
        async query(statement) {
          statements.push(statement)
        },
        release() {
          released = true
        },
      }
    },
  }

  await initializeQrAGDatabase(database)

  assert.equal(statements[0], 'BEGIN')
  assert.match(statements[1], /barcode_id UUID NOT NULL UNIQUE/)
  assert.match(statements[1], /image_public_id TEXT/)
  assert.match(statements[1], /artist VARCHAR\(160\)/)
  assert.match(statements[1], /updated_at TIMESTAMPTZ/)
  assert.match(statements[1], /artworks_updated_at_trigger/)
  assert.equal(statements[2], 'COMMIT')
  assert.equal(released, true)
})

test('QRAG schema initialization rolls back and reports migration failures', async () => {
  const statements = []
  const migrationError = new Error('schema migration failed')
  const database = {
    async connect() {
      return {
        async query(statement) {
          statements.push(statement)
          if (statement.includes('CREATE TABLE')) throw migrationError
        },
        release() {},
      }
    },
  }

  await assert.rejects(initializeQrAGDatabase(database), migrationError)
  assert.equal(statements[0], 'BEGIN')
  assert.match(statements[1], /CREATE TABLE/)
  assert.equal(statements[2], 'ROLLBACK')
})

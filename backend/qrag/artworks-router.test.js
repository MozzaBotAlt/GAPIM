import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { test } from 'node:test'
import { createArtworkRouter } from './artworks-router.js'

async function withArtworkServer(pool, run, options = {}) {
  const app = express()
  app.use(express.json())
  app.use('/api/artworks', createArtworkRouter({ pool, cloudinary: null, ...options }))
  const server = app.listen(0)
  await once(server, 'listening')

  try {
    await run(`http://127.0.0.1:${server.address().port}/api/artworks`)
  } finally {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
}

test('artwork lookup accepts prefixed barcode UUIDs', async () => {
  const barcodeId = 'c71bff63-5990-442b-a8c0-1e9aca73b552'
  let query

  await withArtworkServer({
    async query(text, values) {
      query = { text, values }
      return { rows: [{ barcode_id: barcodeId }], rowCount: 1 }
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}?id=ARTWORK%3A${barcodeId}`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).barcode_id, barcodeId)
  })

  assert.match(query.text, /WHERE barcode_id = \$1::uuid/)
  assert.deepEqual(query.values, [barcodeId])
})

test('artwork lookup retains legacy qr_id support', async () => {
  let query

  await withArtworkServer({
    async query(text, values) {
      query = { text, values }
      return { rows: [{ qr_id: 'legacy-id' }], rowCount: 1 }
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}?id=legacy-id`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).qr_id, 'legacy-id')
  })

  assert.match(query.text, /WHERE qr_id = \$1/)
  assert.deepEqual(query.values, ['legacy-id'])
})

test('artwork updates require the configured admin token', async () => {
  const barcodeId = 'c71bff63-5990-442b-a8c0-1e9aca73b552'

  await withArtworkServer({
    async query() {
      throw new Error('Unauthorized update reached the database.')
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}?id=${barcodeId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated title' }),
    })
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error, 'admin_auth_not_configured')
  }, { adminApiToken: '' })
})

test('authorized artwork updates preserve the existing Cloudinary image', async () => {
  const barcodeId = 'c71bff63-5990-442b-a8c0-1e9aca73b552'
  const statements = []
  let updatedRow
  let released = false
  const pool = {
    async connect() {
      return {
        async query(text, values) {
          statements.push(text)
          if (text === 'BEGIN' || text === 'COMMIT') return { rows: [], rowCount: 0 }
          if (text.includes('SELECT')) {
            return { rows: [{ qr_id: 'legacy-id', image_public_id: 'existing-image' }], rowCount: 1 }
          }
          updatedRow = {
            qr_id: 'legacy-id',
            barcode_id: barcodeId,
            title: values[1],
            description: '',
            image_public_id: 'existing-image',
          }
          return { rows: [updatedRow], rowCount: 1 }
        },
        release() {
          released = true
        },
      }
    },
  }
  const adminApiToken = 'a'.repeat(32)

  await withArtworkServer(pool, async (baseUrl) => {
    const response = await fetch(`${baseUrl}?id=${barcodeId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': adminApiToken,
      },
      body: JSON.stringify({ title: 'Updated title' }),
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).title, 'Updated title')
  }, { adminApiToken })

  assert.ok(statements.includes('COMMIT'))
  assert.equal(updatedRow.title, 'Updated title')
  assert.equal(released, true)
})

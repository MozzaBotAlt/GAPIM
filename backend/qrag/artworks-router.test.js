import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { test } from 'node:test'
import { createArtworkRouter } from './artworks-router.js'

async function withArtworkServer(pool, run) {
  const app = express()
  app.use('/api/artworks', createArtworkRouter({ pool, cloudinary: null }))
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

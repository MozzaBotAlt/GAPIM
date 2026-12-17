import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Writable } from 'node:stream'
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

  test('student details are saved on upload and remain optional', async () => {
    const saved = []
    const pool = {
      async query(text, values) {
        saved.push(values)
        return { rows: [{ artist: values[5], student_class: values[6], student_batch: values[7] }] }
      },
    }
    const cloudinary = {
      uploader: {
        upload_stream(_options, callback) {
          return new Writable({
            write(_chunk, _encoding, done) { done() },
            final(done) { callback(null, { secure_url: 'https://example.test/image', public_id: 'image' }); done() },
          })
        },
      },
    }
    await withArtworkServer(pool, async (baseUrl) => {
      async function upload(fields) {
        const data = new FormData()
        data.set('title', 'Artwork')
        data.set('image', new Blob(['image'], { type: 'image/jpeg' }), 'art.jpg')
        for (const [field, value] of Object.entries(fields)) data.set(field, value)
        return fetch(baseUrl, { method: 'POST', body: data })
      }
      const response = await upload({ artist: '  A Student  ', student_class: ' 4 Amanah ', student_batch: ' Batch One ' })
      assert.equal(response.status, 201)
      assert.deepEqual(await response.json(), { artist: 'A Student', student_class: '4 Amanah', student_batch: 'Batch One' })
      assert.equal((await upload({})).status, 201)
      assert.deepEqual(saved[1].slice(5), [null, null, null])
      assert.equal((await upload({ student_class: 'x'.repeat(161) })).status, 400)
      assert.equal(saved.length, 2)
    }, { cloudinary })
  })

  test('admins can update or clear student details and invalid values are rejected', async () => {
    const updates = []
    const pool = {
      async connect() {
        return {
          async query(text, values) {
            if (text.startsWith('SELECT')) return { rows: [{ qr_id: 'stop' }], rowCount: 1 }
            if (text.startsWith('UPDATE')) {
              updates.push({ text, values })
              return { rows: [{ artist: values[1], student_class: values[2], student_batch: values[3] }], rowCount: 1 }
            }
            return { rows: [], rowCount: 0 }
          },
          release() {},
        }
      },
    }
    const token = 'a'.repeat(32)
    await withArtworkServer(pool, async (baseUrl) => {
      const update = (body) => fetch(`${baseUrl}?id=stop`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
        body: JSON.stringify(body),
      })
      const response = await update({ artist: ' Student ', student_class: '', student_batch: ' Batch ' })
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { artist: 'Student', student_class: null, student_batch: 'Batch' })
      assert.equal((await update({ student_batch: 123 })).status, 400)
      assert.equal((await update({ artist: 'x'.repeat(161) })).status, 400)
      assert.equal(updates.length, 1)
    }, { adminApiToken: token })
    assert.deepEqual(updates[0].values, ['stop', 'Student', null, 'Batch'])
  })

  test('tour list orders numbered stops before unnumbered artworks', async () => {
    let statement
    await withArtworkServer({
      async query(text) {
        statement = text
        return { rows: [] }
      },
    }, async (baseUrl) => {
      const response = await fetch(baseUrl)
      assert.equal(response.status, 200)
    })
    assert.match(statement, /ORDER BY tour_order ASC NULLS LAST, created_at DESC/)
  })

  test('tour order accepts positive integers and rejects invalid values', async () => {
    const updates = []
    const pool = {
      async connect() {
        return {
          async query(text, values) {
            if (text.startsWith('SELECT')) return { rows: [{ qr_id: 'stop' }], rowCount: 1 }
            if (text.startsWith('UPDATE')) {
              updates.push(values)
              return { rows: [{ qr_id: 'stop', tour_order: values[1] }], rowCount: 1 }
            }
            return { rows: [], rowCount: 0 }
          },
          release() {},
        }
      },
    }
    const token = 'a'.repeat(32)
    await withArtworkServer(pool, async (baseUrl) => {
      for (const [value, expected] of [[2, 2], ['', null]]) {
        const response = await fetch(`${baseUrl}?id=stop`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
          body: JSON.stringify({ tour_order: value }),
        })
        assert.equal(response.status, 200)
        assert.equal((await response.json()).tour_order, expected)
      }
      for (const value of [-1, 0, '1.5', '2147483648']) {
        const response = await fetch(`${baseUrl}?id=stop`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
          body: JSON.stringify({ tour_order: value }),
        })
        assert.equal(response.status, 400)
      }
    }, { adminApiToken: token })
    assert.deepEqual(updates, [['stop', 2], ['stop', null]])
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

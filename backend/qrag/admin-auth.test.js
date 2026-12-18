import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import bcrypt from 'bcryptjs'
import express from 'express'
import { createAdminAuthRouter } from './admin-auth.js'

class MemoryPool {
  constructor(passwordHash) {
    this.credentials = { password_hash: passwordHash, token_version: 1 }
    this.sessions = new Map()
  }

  async query(sql, values = []) {
    const text = sql.replace(/\s+/g, ' ').trim()
    if (text.startsWith('SELECT password_hash')) return { rows: this.credentials ? [{ ...this.credentials }] : [] }
    if (text.startsWith('DELETE FROM qrag_admin_sessions WHERE expires_at')) return { rowCount: 0 }
    if (text.startsWith('INSERT INTO qrag_admin_sessions')) {
      if (this.credentials.token_version !== values[2]) return { rowCount: 0 }
      this.sessions.set(values[0], values[2])
      return { rowCount: 1 }
    }
    if (text.startsWith('SELECT c.')) {
      const active = this.sessions.get(values[0]) === this.credentials.token_version
      return { rows: active ? [{ ...this.credentials }] : [] }
    }
    if (text.startsWith('UPDATE qrag_admin_credentials')) {
      if (this.credentials.token_version !== values[1] || this.sessions.get(values[2]) !== values[1]) return { rowCount: 0 }
      this.credentials.password_hash = values[0]
      this.credentials.token_version++
      return { rowCount: 1 }
    }
    if (text.startsWith('DELETE FROM qrag_admin_sessions WHERE token_hash')) {
      this.sessions.delete(values[0])
      return { rowCount: 1 }
    }
    throw new Error(`Unexpected SQL: ${text}`)
  }
}

async function withServer(pool, run) {
  const app = express()
  app.use(express.json())
  app.use('/api/qrag/admin', createAdminAuthRouter({ pool }))
  const server = app.listen(0)
  await once(server, 'listening')
  try {
    await run(`http://127.0.0.1:${server.address().port}/api/qrag/admin`)
  } finally {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
}

test('password login, rotation, and logout invalidate backend sessions', async () => {
  const original = 'old password 123'
  const replacement = 'new password 456'
  const pool = new MemoryPool(await bcrypt.hash(original, 4))
  await withServer(pool, async (url) => {
    const login = (password) => fetch(`${url}/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
    })
    assert.equal((await login('wrong password')).status, 401)
    const first = await (await login(original)).json()
    const second = await (await login(original)).json()
    const auth = (token) => ({ authorization: `Bearer ${token}` })
    assert.equal((await fetch(`${url}/session`, { headers: auth(first.token) })).status, 200)
    const change = (currentPassword, newPassword) => fetch(`${url}/password`, {
      method: 'PUT',
      headers: { ...auth(first.token), 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    })
    assert.equal((await change('wrong password', replacement)).status, 401)
    assert.equal((await change(original, 'short')).status, 400)
    assert.equal((await change(original, 'é'.repeat(37))).status, 400)
    assert.equal((await change(original, replacement)).status, 200)
    assert.equal((await fetch(`${url}/session`, { headers: auth(first.token) })).status, 401)
    assert.equal((await fetch(`${url}/session`, { headers: auth(second.token) })).status, 401)
    assert.equal((await login(original)).status, 401)
    const next = await (await login(replacement)).json()
    assert.equal((await fetch(`${url}/session`, { method: 'DELETE', headers: auth(next.token) })).status, 200)
    assert.equal((await fetch(`${url}/session`, { headers: auth(next.token) })).status, 401)
  })
})

test('uninitialized credentials fail closed', async () => {
  const pool = new MemoryPool(null)
  pool.credentials = null
  await withServer(pool, async (url) => {
    const response = await fetch(`${url}/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'some password' }),
    })
    assert.equal(response.status, 503)
  })
})

import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import express from 'express'
import rateLimit from 'express-rate-limit'

const SESSION_SECONDS = 8 * 60 * 60
const TOKEN_PATTERN = /^[a-f0-9]{64}$/

export function validPassword(password) {
  return typeof password === 'string' && password.length >= 12 && Buffer.byteLength(password) <= 72
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function bearerToken(request) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(request.get('authorization') || '')
  return match && TOKEN_PATTERN.test(match[1]) ? match[1] : null
}

export function createAdminAuthRouter({ pool }) {
  if (!pool) throw new Error('QRAG admin authentication requires a Postgres pool.')
  const router = express.Router()
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again later.' },
  })

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })

  router.post('/session', limiter, async (request, response) => {
    const password = request.body?.password
    if (typeof password !== 'string' || Buffer.byteLength(password) > 72 || !password) {
      return response.status(400).json({ error: 'Enter a valid password.' })
    }
    try {
      const { rows } = await pool.query(
        'SELECT password_hash, token_version FROM qrag_admin_credentials WHERE singleton = TRUE',
      )
      const credentials = rows[0]
      if (!credentials) return response.status(503).json({ error: 'Admin password has not been initialized.' })
      if (!await bcrypt.compare(password, credentials.password_hash)) {
        return response.status(401).json({ error: 'Invalid password.' })
      }
      const token = randomBytes(32).toString('hex')
      await pool.query('DELETE FROM qrag_admin_sessions WHERE expires_at <= NOW()')
      const result = await pool.query(
        `INSERT INTO qrag_admin_sessions (token_hash, token_version, expires_at)
         SELECT $1, token_version, NOW() + ($2 * INTERVAL '1 second')
         FROM qrag_admin_credentials WHERE singleton = TRUE AND token_version = $3`,
        [tokenHash(token), SESSION_SECONDS, credentials.token_version],
      )
      if (!result.rowCount) return response.status(401).json({ error: 'Password changed. Sign in again.' })
      return response.json({ token })
    } catch (error) {
      console.error('QRAG admin sign-in failed', error)
      return response.status(503).json({ error: 'Admin access is temporarily unavailable.' })
    }
  })

  router.get('/session', async (request, response) => {
    const token = bearerToken(request)
    if (!token) return response.status(401).json({ error: 'Admin sign-in is required.' })
    try {
      const { rows } = await pool.query(
        `SELECT c.token_version FROM qrag_admin_sessions s
         JOIN qrag_admin_credentials c ON c.singleton = TRUE AND c.token_version = s.token_version
         WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
        [tokenHash(token)],
      )
      if (!rows[0]) return response.status(401).json({ error: 'Admin session is no longer active.' })
      return response.json({ authenticated: true })
    } catch (error) {
      console.error('QRAG admin session validation failed', error)
      return response.status(503).json({ error: 'Admin access is temporarily unavailable.' })
    }
  })

  router.put('/password', limiter, async (request, response) => {
    const token = bearerToken(request)
    if (!token) return response.status(401).json({ error: 'Admin sign-in is required.' })
    const { currentPassword, newPassword } = request.body || {}
    if (typeof currentPassword !== 'string' || !currentPassword || Buffer.byteLength(currentPassword) > 72 || !validPassword(newPassword)) {
      return response.status(400).json({ error: 'New password must be at least 12 characters and at most 72 UTF-8 bytes.' })
    }
    try {
      const hash = tokenHash(token)
      const { rows } = await pool.query(
        `SELECT c.password_hash, c.token_version FROM qrag_admin_sessions s
         JOIN qrag_admin_credentials c ON c.singleton = TRUE AND c.token_version = s.token_version
         WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
        [hash],
      )
      const credentials = rows[0]
      if (!credentials) return response.status(401).json({ error: 'Admin session is no longer active.' })
      if (!await bcrypt.compare(currentPassword, credentials.password_hash)) {
        return response.status(401).json({ error: 'Current password is incorrect.' })
      }
      const passwordHash = await bcrypt.hash(newPassword, 12)
      const result = await pool.query(
        `UPDATE qrag_admin_credentials c
         SET password_hash = $1, token_version = token_version + 1, updated_at = NOW()
         WHERE c.singleton = TRUE AND c.token_version = $2
         AND EXISTS (SELECT 1 FROM qrag_admin_sessions s WHERE s.token_hash = $3
                     AND s.token_version = c.token_version AND s.expires_at > NOW())`,
        [passwordHash, credentials.token_version, hash],
      )
      if (!result.rowCount) return response.status(401).json({ error: 'Admin session is no longer active.' })
      return response.json({ changed: true })
    } catch (error) {
      console.error('QRAG password change failed', error)
      return response.status(503).json({ error: 'Password change is temporarily unavailable.' })
    }
  })

  router.delete('/session', async (request, response) => {
    const token = bearerToken(request)
    if (!token) return response.status(401).json({ error: 'Admin sign-in is required.' })
    try {
      await pool.query('DELETE FROM qrag_admin_sessions WHERE token_hash = $1', [tokenHash(token)])
      return response.json({ authenticated: false })
    } catch (error) {
      console.error('QRAG admin sign-out failed', error)
      return response.status(503).json({ error: 'Sign-out is temporarily unavailable.' })
    }
  })
  return router
}

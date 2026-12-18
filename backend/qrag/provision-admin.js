import bcrypt from 'bcryptjs'
import { getQrAGPool } from './database.js'
import { validPassword } from './admin-auth.js'

const password = process.env.QRAG_ADMIN_PASSWORD
const reset = process.argv.slice(2)
if (reset.length > 1 || (reset.length === 1 && reset[0] !== '--reset')) {
  throw new Error('Usage: node qrag/provision-admin.js [--reset]')
}
if (!validPassword(password)) {
  throw new Error('Set QRAG_ADMIN_PASSWORD to at least 12 characters and at most 72 UTF-8 bytes.')
}

const pool = getQrAGPool()
if (!pool) throw new Error('Database connection is unavailable.')
try {
  const hash = await bcrypt.hash(password, 12)
  const conflict = reset.length
    ? 'DO UPDATE SET password_hash = EXCLUDED.password_hash, token_version = qrag_admin_credentials.token_version + 1, updated_at = NOW()'
    : 'DO NOTHING'
  const result = await pool.query(
    `INSERT INTO qrag_admin_credentials (password_hash) VALUES ($1) ON CONFLICT (singleton) ${conflict}`,
    [hash],
  )
  if (!result.rowCount) throw new Error('Admin password is already initialized; change it in the admin panel.')
  console.log(reset.length ? 'QRAG admin password reset; previous sessions are revoked.' : 'QRAG admin password initialized.')
} finally {
  await pool.end()
}

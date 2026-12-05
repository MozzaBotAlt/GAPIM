import express, { type ErrorRequestHandler } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import multer from 'multer'
import { config } from './config.js'
import { pool } from './db.js'
import artworkRoutes from './routes/artworks.js'

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(helmet())
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}))
app.use(express.json({ limit: '64kb' }))

app.get('/health', async (_request, response) => {
  try {
    await pool.query('SELECT 1')
    response.json({ status: 'ok' })
  } catch (error) {
    console.error('Health check could not reach PostgreSQL', error)
    response.status(503).json({ status: 'error', error: 'Database unavailable.' })
  }
})

app.use('/api/artworks', artworkRoutes)

app.use((_request, response) => {
  response.status(404).json({ error: 'Route not found.' })
})

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE'
    response.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? 'Image exceeds the upload size limit.' : error.message,
    })
    return
  }

  if (error instanceof Error && error.message.startsWith('Choose a JPEG')) {
    response.status(400).json({ error: error.message })
    return
  }

  if (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === '22P02'
  ) {
    response.status(400).json({ error: 'Artwork ID must be a valid UUID.' })
    return
  }

  console.error('Unhandled backend request error', error)
  response.status(500).json({ error: 'The backend could not complete the request.' })
}

app.use(errorHandler)

const server = app.listen(config.port, () => {
  console.log(`QRAG artwork backend listening on port ${config.port}`)
})

async function shutdown(signal: string) {
  console.log(`${signal} received; closing backend.`)
  server.close(async (error) => {
    if (error) {
      console.error('HTTP server failed to close cleanly', error)
      process.exitCode = 1
    }
    try {
      await pool.end()
    } catch (poolError) {
      console.error('PostgreSQL pool failed to close cleanly', poolError)
      process.exitCode = 1
    }
  })
}

process.on('SIGINT', () => { void shutdown('SIGINT') })
process.on('SIGTERM', () => { void shutdown('SIGTERM') })

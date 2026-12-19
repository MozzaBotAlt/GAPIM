import { randomUUID, timingSafeEqual } from 'node:crypto'
import express from 'express'
import multer from 'multer'

const MAX_FILE_SIZE = Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024)
if (!Number.isSafeInteger(MAX_FILE_SIZE) || MAX_FILE_SIZE < 1 || MAX_FILE_SIZE > 10 * 1024 * 1024) {
  throw new Error('MAX_UPLOAD_BYTES must be between 1 and 10485760.')
}
const MAX_TITLE_LENGTH = 160
const MAX_DESCRIPTION_LENGTH = 5000
const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const artworkFields = 'qr_id, barcode_id::text AS barcode_id, title, description, artist, student_class, student_batch, year, medium, image_url, image_public_id, accent, tour_order, created_at, updated_at'
const studentFields = ['artist', 'student_class', 'student_batch']
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 24, fieldSize: 64 * 1024, parts: 25 },
  fileFilter: (_request, file, callback) => {
    if (!allowedImageTypes.has(file.mimetype)) {
      callback(new Error('Choose a JPEG, PNG, or WebP image.'))
      return
    }
    callback(null, true)
  },
})

async function findArtworkById(queryable, artworkId, fields, lock = false) {
  const lockClause = lock ? ' FOR UPDATE' : ''
  if (UUID_PATTERN.test(artworkId)) {
    const byBarcodeId = await queryable.query(
      `SELECT ${fields} FROM artworks WHERE barcode_id = $1::uuid${lockClause}`,
      [artworkId],
    )
    if (byBarcodeId.rowCount > 0) return byBarcodeId
  }

  return queryable.query(
    `SELECT ${fields} FROM artworks WHERE qr_id = $1${lockClause}`,
    [artworkId],
  )
}

function uploadToCloudinary(cloudinary, buffer) {
  if (!cloudinary) {
    return Promise.reject(new Error('Artwork image hosting is not configured.'))
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: process.env.CLOUDINARY_FOLDER || 'qrag/artworks',
        resource_type: 'image',
        transformation: [{ width: 1800, height: 1800, crop: 'limit' }],
      },
      (error, result) => {
        if (error) reject(error)
        else if (!result?.secure_url || !result.public_id) reject(new Error('Image hosting returned an incomplete result.'))
        else resolve(result)
      },
    )
    stream.end(buffer)
  })
}

async function removeHostedImage(cloudinary, publicId) {
  if (!publicId) return
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' })
  } catch (error) {
    console.error('Could not remove hosted artwork image', error)
  }
}

function normalizeArtworkId(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/^ARTWORK:/i, '').trim()
}

function createArtworkRouter({ pool, cloudinary, adminApiToken = process.env.ADMIN_API_TOKEN }) {
  if (!pool) throw new Error('Artwork router requires a Postgres pool.')
  const router = express.Router()

  function requireAdmin(request, response, next) {
    if (!adminApiToken || Buffer.byteLength(adminApiToken) < 32) {
      return response.status(503).json({ error: 'admin_auth_not_configured' })
    }

    const provided = request.get('x-admin-token') || ''
    const providedBytes = Buffer.from(provided)
    const expectedBytes = Buffer.from(adminApiToken)
    if (
      providedBytes.length !== expectedBytes.length
      || !timingSafeEqual(providedBytes, expectedBytes)
    ) {
      return response.status(401).json({ error: 'Admin authorization is required.' })
    }

    return next()
  }

  router.get('/', async (request, response) => {
    const rawId = request.query.barcode_id ?? request.query.id
    const hasId = rawId !== undefined
    const artworkId = normalizeArtworkId(rawId)
    if (hasId && !artworkId) return response.status(400).json({ error: 'A valid artwork ID is required.' })

    try {
      if (artworkId) {
        const result = await findArtworkById(pool, artworkId, artworkFields)
        if (result.rowCount === 0) return response.status(404).json({ error: 'Artwork not found.' })
        return response.json(result.rows[0])
      }

      const result = await pool.query(
        `SELECT ${artworkFields} FROM artworks ORDER BY tour_order ASC NULLS LAST, created_at DESC LIMIT 200`,
      )
      return response.json(result.rows)
    } catch (error) {
      console.error('Artwork feed query failed', error)
      return response.status(500).json({ error: 'Could not load artworks.' })
    }
  })

  router.post('/', upload.single('image'), async (request, response) => {
    if (!cloudinary) {
      return response.status(503).json({ error: 'Artwork image hosting is not configured.' })
    }

    const body = request.body || {}
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const file = request.file

    if (!title || title.length > MAX_TITLE_LENGTH) {
      return response.status(400).json({ error: 'Title is required and must be 160 characters or fewer.' })
    }
    if (typeof body.description !== 'undefined' && typeof body.description !== 'string') {
      return response.status(400).json({ error: 'Description must be text.' })
    }
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      return response.status(400).json({ error: 'Description must be 5000 characters or fewer.' })
    }
    for (const field of studentFields) {
      if (body[field] !== undefined && (typeof body[field] !== 'string' || body[field].trim().length > 160)) {
        return response.status(400).json({ error: `${field} must be text of 160 characters or fewer.` })
      }
    }
    if (!file) return response.status(400).json({ error: 'An artwork image is required.' })
    let hostedImage
    try {
      hostedImage = await uploadToCloudinary(cloudinary, file.buffer)
      const result = await pool.query(
        `INSERT INTO artworks (qr_id, title, description, image_url, image_public_id, artist, student_class, student_batch)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${artworkFields}`,
        [randomUUID(), title, description, hostedImage.secure_url, hostedImage.public_id,
          ...studentFields.map((field) => body[field]?.trim() || null)],
      )
      return response.status(201).json(result.rows[0])
    } catch (error) {
      if (hostedImage) await removeHostedImage(cloudinary, hostedImage.public_id)
      console.error('Artwork upload failed', error)
      return response.status(500).json({ error: 'Could not save artwork. Please try again.' })
    }
  })

  router.put('/', requireAdmin, upload.single('image'), async (request, response) => {
    const rawId = request.query.barcode_id ?? request.query.id
    const artworkId = normalizeArtworkId(rawId)
    const body = request.body || {}
    const file = request.file
    const hasTitle = Object.prototype.hasOwnProperty.call(body, 'title')
    const hasDescription = Object.prototype.hasOwnProperty.call(body, 'description')
    const hasTourOrder = Object.prototype.hasOwnProperty.call(body, 'tour_order')
    const updatedStudentFields = studentFields.filter((field) => Object.prototype.hasOwnProperty.call(body, field))

    if (!artworkId) return response.status(400).json({ error: 'A valid artwork ID is required in the id query parameter.' })
    if (!hasTitle && !hasDescription && !hasTourOrder && !updatedStudentFields.length && !file) {
      return response.status(400).json({ error: 'Provide artwork details or a replacement image to update.' })
    }
    if (hasTitle && (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > MAX_TITLE_LENGTH)) {
      return response.status(400).json({ error: 'Title must be non-empty and 160 characters or fewer.' })
    }
    if (hasDescription && (typeof body.description !== 'string' || body.description.trim().length > MAX_DESCRIPTION_LENGTH)) {
      return response.status(400).json({ error: 'Description must be text and 5000 characters or fewer.' })
    }
    for (const field of updatedStudentFields) {
      if (typeof body[field] !== 'string' || body[field].trim().length > 160) {
        return response.status(400).json({ error: `${field} must be text of 160 characters or fewer.` })
      }
    }
    const tourOrder = body.tour_order === '' || body.tour_order === null ? null : Number(body.tour_order)
    if (hasTourOrder && body.tour_order !== '' && body.tour_order !== null && (
      !['string', 'number'].includes(typeof body.tour_order) ||
      !/^\d+$/.test(String(body.tour_order)) || !Number.isSafeInteger(tourOrder) || tourOrder < 1 || tourOrder > 2147483647
    )) {
      return response.status(400).json({ error: 'Tour order must be a positive whole number or blank.' })
    }
    if (file && !cloudinary) {
      return response.status(503).json({ error: 'Artwork image hosting is not configured.' })
    }
    let hostedImage
    let client
    let inTransaction = false
    try {
      if (file) hostedImage = await uploadToCloudinary(cloudinary, file.buffer)
      client = await pool.connect()
      await client.query('BEGIN')
      inTransaction = true

      const existing = await findArtworkById(client, artworkId, 'qr_id, image_public_id', true)
      if (existing.rowCount === 0) {
        await client.query('ROLLBACK')
        inTransaction = false
        if (hostedImage) await removeHostedImage(cloudinary, hostedImage.public_id)
        return response.status(404).json({ error: 'Artwork not found.' })
      }

      const values = [existing.rows[0].qr_id]
      const assignments = []
      if (hasTitle) {
        values.push(body.title.trim())
        assignments.push(`title = $${values.length}`)
      }
      if (hasDescription) {
        values.push(body.description.trim())
        assignments.push(`description = $${values.length}`)
      }
      if (hasTourOrder) {
        values.push(tourOrder)
        assignments.push(`tour_order = $${values.length}`)
      }
      for (const field of updatedStudentFields) {
        values.push(body[field].trim() || null)
        assignments.push(`${field} = $${values.length}`)
      }
      if (hostedImage) {
        values.push(hostedImage.secure_url)
        assignments.push(`image_url = $${values.length}`)
        values.push(hostedImage.public_id)
        assignments.push(`image_public_id = $${values.length}`)
      }

      const result = await client.query(
        `UPDATE artworks SET ${assignments.join(', ')} WHERE qr_id = $1 RETURNING ${artworkFields}`,
        values,
      )
      await client.query('COMMIT')
      inTransaction = false

      if (hostedImage && existing.rows[0].image_public_id) {
        await removeHostedImage(cloudinary, existing.rows[0].image_public_id)
      }
      return response.json(result.rows[0])
    } catch (error) {
      if (inTransaction && client) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          console.error('Artwork update rollback failed', rollbackError)
        }
      }
      if (hostedImage) await removeHostedImage(cloudinary, hostedImage.public_id)
      console.error('Artwork update failed', error)
      return response.status(500).json({ error: 'Could not update artwork. Please try again.' })
    } finally {
      client?.release()
    }
  })

  router.use((error, request, response, next) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
      return response.status(status).json({
        error: error.code === 'LIMIT_FILE_SIZE' ? 'Image exceeds the upload size limit.' : error.message,
      })
    }
    if (error instanceof Error && error.message.startsWith('Choose a JPEG')) {
      return response.status(400).json({ error: error.message })
    }
    console.error('Artwork route failed', error)
    return response.status(500).json({ error: 'Artwork request failed.' })
  })

  return router
}

export { createArtworkRouter }

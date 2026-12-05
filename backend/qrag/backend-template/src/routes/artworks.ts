import { Router } from 'express'
import multer from 'multer'
import { deleteArtworkImage, uploadArtworkImage } from '../cloudinary.js'
import { config } from '../config.js'
import { pool } from '../db.js'
import { requireAdmin } from '../admin-auth.js'

type ArtworkRow = {
  barcode_id: string
  title: string
  description: string
  artist: string | null
  year: string | null
  medium: string | null
  image_url: string
  image_public_id: string
  accent: string | null
  created_at: Date
  updated_at: Date
}

const router = Router()
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      callback(new Error('Choose a JPEG, PNG, or WebP image.'))
      return
    }
    callback(null, true)
  },
})

function toArtwork(row: ArtworkRow) {
  return {
    barcode_id: row.barcode_id,
    qr_id: row.barcode_id,
    title: row.title,
    description: row.description,
    artist: row.artist,
    year: row.year,
    medium: row.medium,
    image_url: row.image_url,
    image_public_id: row.image_public_id,
    accent: row.accent,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function readText(value: unknown, field: string, maximumLength: number) {
  if (typeof value !== 'string') throw new Error(`${field} must be a string.`)
  const result = value.trim()
  if (result.length > maximumLength) throw new Error(`${field} must be at most ${maximumLength} characters.`)
  return result
}

function respondError(response: import('express').Response, error: unknown) {
  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE'
    response.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? 'Image exceeds the upload size limit.' : error.message,
    })
    return
  }

  if (error instanceof Error && (
    error.message.includes('Choose a JPEG')
    || error.message.includes('must be ')
    || error.message.includes('required')
    || error.message.startsWith('Provide a title')
  )) {
    response.status(400).json({ error: error.message })
    return
  }

  console.error('Artwork request failed', error)
  response.status(502).json({ error: 'Artwork could not be saved right now.' })
}

function getId(request: import('express').Request) {
  const id = request.query.id ?? request.query.barcode_id
  return typeof id === 'string' ? id.trim() : ''
}

router.get('/', async (request, response, next) => {
  try {
    const id = getId(request)
    if (id) {
      const { rows } = await pool.query<ArtworkRow>(
        `SELECT barcode_id, title, description, artist, year, medium,
                image_url, image_public_id, accent, created_at, updated_at
         FROM artworks WHERE barcode_id = $1`,
        [id],
      )
      if (!rows[0]) {
        response.status(404).json({ error: 'Artwork not found.' })
        return
      }
      response.json(toArtwork(rows[0]))
      return
    }

    const { rows } = await pool.query<ArtworkRow>(
      `SELECT barcode_id, title, description, artist, year, medium,
              image_url, image_public_id, accent, created_at, updated_at
       FROM artworks ORDER BY created_at DESC LIMIT 200`,
    )
    response.json(rows.map(toArtwork))
  } catch (error) {
    next(error)
  }
})

router.post('/', imageUpload.single('image'), async (request, response) => {
  let uploaded: Awaited<ReturnType<typeof uploadArtworkImage>> | undefined
  try {
    const title = readText(request.body.title, 'Title', 160)
    const description = readText(request.body.description ?? '', 'Description', 5000)
    if (!title) throw new Error('Title is required.')
    if (!request.file) throw new Error('An image is required.')

    uploaded = await uploadArtworkImage(request.file.buffer)
    const { rows } = await pool.query<ArtworkRow>(
      `INSERT INTO artworks (title, description, image_url, image_public_id)
       VALUES ($1, $2, $3, $4)
       RETURNING barcode_id, title, description, artist, year, medium,
                 image_url, image_public_id, accent, created_at, updated_at`,
      [title, description, uploaded.url, uploaded.publicId],
    )
    uploaded = undefined
    response.status(201).json(toArtwork(rows[0]))
  } catch (error) {
    if (uploaded) {
      try {
        await deleteArtworkImage(uploaded.publicId)
      } catch (cleanupError) {
        console.error('Could not clean up an image after a failed artwork insert', cleanupError)
      }
    }
    respondError(response, error)
  }
})

router.put('/', requireAdmin, imageUpload.single('image'), async (request, response) => {
  let uploaded: Awaited<ReturnType<typeof uploadArtworkImage>> | undefined
  try {
    const id = getId(request)
    if (!id) {
      response.status(400).json({ error: 'An artwork ID is required.' })
      return
    }

    const { rows: existingRows } = await pool.query<ArtworkRow>(
      `SELECT barcode_id, title, description, artist, year, medium,
              image_url, image_public_id, accent, created_at, updated_at
       FROM artworks WHERE barcode_id = $1`,
      [id],
    )
    const existing = existingRows[0]
    if (!existing) {
      response.status(404).json({ error: 'Artwork not found.' })
      return
    }

    const updates: string[] = []
    const values: unknown[] = []
    if (Object.prototype.hasOwnProperty.call(request.body, 'title')) {
      const title = readText(request.body.title, 'Title', 160)
      if (!title) throw new Error('Title is required.')
      values.push(title)
      updates.push(`title = $${values.length}`)
    }
    if (Object.prototype.hasOwnProperty.call(request.body, 'description')) {
      values.push(readText(request.body.description, 'Description', 5000))
      updates.push(`description = $${values.length}`)
    }
    if (request.file) {
      uploaded = await uploadArtworkImage(request.file.buffer)
      values.push(uploaded.url)
      updates.push(`image_url = $${values.length}`)
      values.push(uploaded.publicId)
      updates.push(`image_public_id = $${values.length}`)
    }
    if (!updates.length) throw new Error('Provide a title, description, or image to update.')

    values.push(id)
    const { rows } = await pool.query<ArtworkRow>(
      `UPDATE artworks SET ${updates.join(', ')}
       WHERE barcode_id = $${values.length}
       RETURNING barcode_id, title, description, artist, year, medium,
                 image_url, image_public_id, accent, created_at, updated_at`,
      values,
    )

    uploaded = undefined
    response.json(toArtwork(rows[0]))
    if (request.file && existing.image_public_id) {
      try {
        await deleteArtworkImage(existing.image_public_id)
      } catch (cleanupError) {
        console.error('Artwork updated, but the previous Cloudinary image could not be removed', cleanupError)
      }
    }
  } catch (error) {
    if (uploaded) {
      try {
        await deleteArtworkImage(uploaded.publicId)
      } catch (cleanupError) {
        console.error('Could not clean up a replacement image after an update failure', cleanupError)
      }
    }
    respondError(response, error)
  }
})

export default router

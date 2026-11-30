import { v2 as cloudinary } from 'cloudinary'
import { createArtworkRouter } from './artworks-router.js'
import { getQrAGPool, initializeQrAGDatabase } from './database.js'

export { initializeQrAGDatabase }

function createCloudinaryClient() {
  if (process.env.CLOUDINARY_URL) {
    cloudinary.config({ secure: true })
    return cloudinary
  }

  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    console.warn('QRAG image uploads are disabled. Configure CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.')
    return null
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  })
  return cloudinary
}

export function createQrAGRouter({ pool = getQrAGPool() } = {}) {
  return createArtworkRouter({ pool, cloudinary: createCloudinaryClient() })
}
import 'dotenv/config'

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

const adminApiToken = required('ADMIN_API_TOKEN')
if (Buffer.byteLength(adminApiToken) < 32) {
  throw new Error('ADMIN_API_TOKEN must contain at least 32 bytes.')
}

export const config = {
  port: Number(process.env.PORT || 3001),
  databaseUrl: required('DATABASE_URL'),
  cloudinaryCloudName: required('CLOUDINARY_CLOUD_NAME'),
  cloudinaryApiKey: required('CLOUDINARY_API_KEY'),
  cloudinaryApiSecret: required('CLOUDINARY_API_SECRET'),
  cloudinaryFolder: process.env.CLOUDINARY_FOLDER?.trim() || 'qrag/artworks',
  adminApiToken,
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024),
}

if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
  throw new Error('PORT must be a valid TCP port.')
}

if (!Number.isSafeInteger(config.maxUploadBytes) || config.maxUploadBytes < 1) {
  throw new Error('MAX_UPLOAD_BYTES must be a positive integer.')
}

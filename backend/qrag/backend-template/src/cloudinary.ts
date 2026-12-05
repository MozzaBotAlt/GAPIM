import { v2 as cloudinary } from 'cloudinary'
import { config } from './config.js'

cloudinary.config({
  cloud_name: config.cloudinaryCloudName,
  api_key: config.cloudinaryApiKey,
  api_secret: config.cloudinaryApiSecret,
  secure: true,
})

export type UploadedImage = {
  url: string
  publicId: string
}

export function uploadArtworkImage(buffer: Buffer): Promise<UploadedImage> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: config.cloudinaryFolder,
      resource_type: 'image',
      transformation: [{ width: 1800, height: 1800, crop: 'limit' }],
    }, (error, result) => {
      if (error) {
        reject(error)
        return
      }
      if (!result?.secure_url || !result.public_id) {
        reject(new Error('Cloudinary returned an incomplete upload result.'))
        return
      }
      resolve({ url: result.secure_url, publicId: result.public_id })
    })
    stream.end(buffer)
  })
}

export async function deleteArtworkImage(publicId: string) {
  const result = await cloudinary.uploader.destroy(publicId, { resource_type: 'image' })
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw new Error(`Cloudinary could not remove old image ${publicId}: ${result.result}`)
  }
}

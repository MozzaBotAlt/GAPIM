import { v2 as cloudinary } from "cloudinary";
import { createMrsmComplaintRouter } from "./router.js";

function createCloudinaryClient() {
  if (process.env.CLOUDINARY_URL) {
    cloudinary.config({ secure: true });
    return cloudinary;
  }
  const {
    CLOUDINARY_CLOUD_NAME: cloudName,
    CLOUDINARY_API_KEY: apiKey,
    CLOUDINARY_API_SECRET: apiSecret,
  } = process.env;
  if (!cloudName || !apiKey || !apiSecret) {
    console.warn(
      "MRSM complaint image uploads are disabled. Configure Cloudinary credentials.",
    );
    return null;
  }
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  return cloudinary;
}

export function createMrsmComplaintsRouter(options = {}) {
  return createMrsmComplaintRouter({
    ...options,
    cloudinary: options.cloudinary ?? createCloudinaryClient(),
  });
}

export { createMrsmComplaintRouter };

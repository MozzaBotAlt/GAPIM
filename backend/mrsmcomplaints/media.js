import multer from "multer";
import { ValidationError } from "./validation.js";

const MAX_IMAGE_BYTES = Number(
  process.env.MRSM_COMPLAINT_MAX_UPLOAD_BYTES || 8 * 1024 * 1024,
);
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

if (!Number.isSafeInteger(MAX_IMAGE_BYTES) || MAX_IMAGE_BYTES < 1 || MAX_IMAGE_BYTES > 10 * 1024 * 1024) {
  throw new Error("MRSM_COMPLAINT_MAX_UPLOAD_BYTES must be between 1 and 10485760.");
}

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 24, fieldSize: 64 * 1024, parts: 25 },
  fileFilter: (_request, file, callback) => {
    if (!allowedImageTypes.has(file.mimetype)) {
      callback(new ValidationError("Choose a JPEG, PNG, or WebP image."));
      return;
    }
    callback(null, true);
  },
});

export function uploadComplaintImage(cloudinary, file, institutionSlug, kind) {
  if (!file) return Promise.resolve(null);
  if (!cloudinary) {
    return Promise.reject(
      new ValidationError("Image hosting is not configured.", 503),
    );
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder:
          process.env.MRSM_COMPLAINT_CLOUDINARY_FOLDER ||
          `mrsmcomplaints/${institutionSlug}/${kind}`,
        resource_type: "image",
        transformation: [{ width: 1800, height: 1800, crop: "limit" }],
        use_filename: false,
        unique_filename: true,
      },
      (error, result) => {
        if (error) {
          reject(error);
        } else if (!result?.secure_url || !result.public_id) {
          reject(new Error("Image hosting returned an incomplete result."));
        } else {
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
            width: result.width,
            height: result.height,
            mimeType: file.mimetype,
            alt: kind === "resolution"
              ? "Proof photograph of the resolved complaint"
              : "Photograph submitted with the complaint",
          });
        }
      },
    );
    stream.end(file.buffer);
  });
}

export async function removeComplaintImage(cloudinary, publicId) {
  if (!cloudinary || !publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (error) {
    console.error("Could not remove an uncommitted MRSM complaint image.", error);
  }
}

export function uploadErrorMessage(error) {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return `Image must be ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB or smaller.`;
  }
  return error?.message || "Image upload is invalid.";
}

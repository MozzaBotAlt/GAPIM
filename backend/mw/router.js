import express from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { getJsonData, saveJsonData } from "../database.js";

const publicApiOrigin = (process.env.PUBLIC_API_ORIGIN || "https://gapim.onrender.com").replace(/\/+$/, "");

const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">
<defs><radialGradient id="g" cx="70%" cy="35%" r="75%"><stop stop-color="#234b82"/><stop offset="1" stop-color="#080f1d"/></radialGradient></defs>
<rect width="1200" height="800" fill="url(#g)"/><circle cx="850" cy="370" r="180" fill="none" stroke="#69d7f5" stroke-opacity=".55"/><circle cx="850" cy="370" r="125" fill="none" stroke="#8db4ff" stroke-opacity=".65"/><text x="72" y="690" fill="#f2f5ff" font-family="Arial,sans-serif" font-size="32" letter-spacing="8">MOZZABOT STUDIO</text>
</svg>`;

const fallbackPosts = [
    {
        id: "fallback-product-update",
        label: "Product update",
        alt: "MozzaBot product update from Instagram",
        permalink: "https://www.instagram.com/mozzabot_official/p/DX3zzBiFOFv/",
        imageFile: "fallback.svg"
    },
    {
        id: "fallback-behind-the-build",
        label: "Behind the build",
        alt: "Behind the build at MozzaBot",
        permalink: "https://www.instagram.com/mozzabot_official/p/DZAjHZLlAjf/",
        imageFile: "fallback.svg"
    },
    {
        id: "fallback-community",
        label: "Community",
        alt: "MozzaBot community update from Instagram",
        permalink: "https://www.instagram.com/mozzabot_official/p/DWk61xvlDnE/",
        imageFile: "fallback.svg"
    }
];

const postLabels = [
    { label: "Product update", alt: "MozzaBot project post" },
    { label: "Behind the build", alt: "MozzaBot studio post" },
    { label: "Community", alt: "MozzaBot community update" }
];
const allowedImageTypes = new Set(["image/avif", "image/jpeg", "image/png", "image/webp"]);
const maxImageBytes = 10 * 1024 * 1024;

function isInstagramPermalink(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" &&
            (url.hostname === "instagram.com" || url.hostname === "www.instagram.com");
    } catch (error) {
        return false;
    }
}

function publicPost(post) {
    return {
        id: String(post.id),
        label: String(post.label),
        alt: String(post.alt),
        permalink: post.permalink,
        imageUrl: post.imageUrl || `${publicApiOrigin}/uploads/social/fallback.svg`
    };
}

async function readPosts(readDocument) {
    const document = await readDocument("social_posts");
    if (!document) return fallbackPosts.map(publicPost);
    const manifest = document.data;
    if (!Array.isArray(manifest)) {
        throw new Error("Social-post manifest must contain an array.");
    }
    return manifest
        .filter((post) =>
            post &&
            typeof post.id === "string" &&
            typeof post.label === "string" &&
            typeof post.alt === "string" &&
            isInstagramPermalink(post.permalink)
        )
        .slice(0, 3)
        .map(publicPost);
}

function isTrustedInstagramMediaUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" &&
            (url.hostname.endsWith(".cdninstagram.com") ||
                url.hostname.endsWith(".fbcdn.net") ||
                url.hostname.endsWith(".fbsbx.com"));
    } catch (error) {
        return false;
    }
}

async function cacheImage(sourceUrl, mediaId, fetchImpl, imageClient) {
    if (!isTrustedInstagramMediaUrl(sourceUrl)) {
        throw new Error("Instagram returned an unsupported image host.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    
    try {
        const response = await fetchImpl(sourceUrl, { redirect: "error", signal: controller.signal });
        if (!response.ok) {
            throw new Error(`Instagram image download returned HTTP ${response.status}.`);
        }

        const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!allowedImageTypes.has(contentType)) {
            throw new Error("Instagram returned an unsupported image type.");
        }

        const contentLength = Number(response.headers.get("content-length"));
        if (Number.isFinite(contentLength) && contentLength > maxImageBytes) {
            throw new Error("Instagram image exceeds the cache size limit.");
        }

        if (!response.body) {
            throw new Error("Instagram image response has no body.");
        }

        const reader = response.body.getReader();
        const chunks = [];
        let imageSize = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            imageSize += value.byteLength;
            if (imageSize > maxImageBytes) {
                await reader.cancel();
                throw new Error("Instagram image exceeds the cache size limit.");
            }
            chunks.push(Buffer.from(value));
        }
        
        if (imageSize === 0) {
            throw new Error("Instagram image has an invalid size.");
        }

        const image = Buffer.concat(chunks, imageSize);
        const publicId = createHash("sha256").update(mediaId).digest("hex").slice(0, 24);
        return await new Promise((resolve, reject) => {
            const stream = imageClient.uploader.upload_stream(
                { folder: "gapim/social", public_id: publicId, overwrite: true, resource_type: "image", timeout: 10000 },
                (error, result) => {
                    if (error) reject(error);
                    else if (!result?.secure_url) reject(new Error("Image hosting returned no URL."));
                    else resolve(result.secure_url);
                }
            );
            stream.end(image);
        });
    } finally {
        clearTimeout(timeout);
    }
}

async function syncPosts(saveDocument, {
    graphVersion = process.env.INSTAGRAM_GRAPH_API_VERSION,
    instagramUserId = process.env.INSTAGRAM_USER_ID,
    instagramAccessToken = process.env.INSTAGRAM_ACCESS_TOKEN,
    fetchImpl = fetch,
    imageClient = cloudinary,
} = {}) {
    if (!/^v\d+\.\d+$/.test(graphVersion || "") || !/^\d+$/.test(instagramUserId || "") || !instagramAccessToken) {
        throw new Error("Instagram Graph API credentials are not configured.");
    }
    if (imageClient === cloudinary && !process.env.CLOUDINARY_URL &&
        !(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)) {
        throw new Error("Cloudinary is not configured for social images.");
    }
    if (imageClient === cloudinary && !process.env.CLOUDINARY_URL) {
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
            secure: true
        });
    }

    const graphUrl = new URL(`https://graph.facebook.com/${graphVersion}/${instagramUserId}/media`);
    graphUrl.searchParams.set("fields", "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp");
    graphUrl.searchParams.set("limit", "20");
    graphUrl.searchParams.set("access_token", instagramAccessToken);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    
    let response, payload;
    try {
        response = await fetchImpl(graphUrl, { redirect: "error", signal: controller.signal });
        if (!response.ok) {
            throw new Error(`Instagram Graph API returned HTTP ${response.status}.`);
        }
        payload = await response.json();
    } finally {
        clearTimeout(timeout);
    }
    if (!Array.isArray(payload.data)) {
        throw new Error("Instagram Graph API returned an invalid media list.");
    }

    const candidates = payload.data.filter((media) => {
        if (!media || typeof media.id !== "string" || !isInstagramPermalink(media.permalink)) {
            return false;
        }
        const imageSource = media.media_type === "VIDEO" ? media.thumbnail_url : media.media_url;
        return typeof imageSource === "string";
    }).slice(0, 3);

    if (candidates.length === 0) {
        throw new Error("Instagram Graph API returned no usable posts.");
    }

    const posts = [];
    for (const [index, media] of candidates.entries()) {
        const { label, alt } = postLabels[index] || {
            label: "Studio update",
            alt: "MozzaBot studio update"
        };
        const imageSource = media.media_type === "VIDEO" ? media.thumbnail_url : media.media_url;
        let imageUrl = `${publicApiOrigin}/uploads/social/fallback.svg`;
        try {
            imageUrl = await cacheImage(imageSource, media.id, fetchImpl, imageClient);
        } catch (error) {
            console.error(`Could not cache Instagram media ${media.id}: ${error.message}`);
        }

        posts.push({
            id: media.id,
            label,
            alt,
            permalink: media.permalink,
            imageUrl
        });
    }

    await saveDocument("social_posts", posts);
    return posts.map(publicPost);
}

function tokenMatches(requestToken, expectedToken) {
    if (!requestToken || !expectedToken) {
        return false;
    }
    const provided = Buffer.from(requestToken);
    const expected = Buffer.from(expectedToken);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function createSocialPostsRouter({
    readDocument = getJsonData,
    saveDocument = saveJsonData,
    syncToken = process.env.SOCIAL_SYNC_TOKEN,
    syncOptions,
} = {}) {
const router = express.Router();
let syncInProgress = false;
router.get("/social-posts", async (req, res, next) => {
    try {
        res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        res.json(await readPosts(readDocument));
    } catch (error) {
        next(error);
    }
});

router.post("/admin/sync-social-posts", async (req, res) => {
    const authorization = req.get("Authorization") || "";
    const requestToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!syncToken) {
        return res.status(503).json({ error: "Social sync is not configured." });
    }
    if (!tokenMatches(requestToken, syncToken)) {
        return res.status(401).json({ error: "Unauthorized." });
    }
    if (syncInProgress) {
        return res.status(409).json({ error: "Social sync is already running." });
    }

    syncInProgress = true;
    try {
        const posts = await syncPosts(saveDocument, syncOptions);
        return res.json({ synced: posts.length, posts });
    } catch (error) {
        console.error(`Instagram post sync failed: ${error.message}`);
        return res.status(502).json({ error: "Instagram post sync failed." });
    } finally {
        syncInProgress = false;
    }
});

return router;
}

export const socialPostsRouter = createSocialPostsRouter();
export function socialFallbackImage(_req, res) {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.type("image/svg+xml").send(fallbackSvg);
}

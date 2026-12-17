import express from "express";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";

const storageDir = process.env.SOCIAL_STORAGE_DIR || path.resolve("storage/social");
const imageDir = path.join(storageDir, "images");
const manifestPath = path.join(storageDir, "posts.json");
const publicApiOrigin = (process.env.PUBLIC_API_ORIGIN || "https://gapim.onrender.com").replace(/\/+$/, "");
const graphVersion = process.env.INSTAGRAM_GRAPH_API_VERSION;
const instagramUserId = process.env.INSTAGRAM_USER_ID;
const instagramAccessToken = process.env.INSTAGRAM_ACCESS_TOKEN;
const syncToken = process.env.SOCIAL_SYNC_TOKEN;
const allowedOrigins = new Set(
    (process.env.SOCIAL_FRONTEND_ORIGINS || "https://mozzabot.vercel.app")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
);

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
const allowedImageTypes = new Map([
    ["image/avif", "avif"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"]
]);
const maxImageBytes = 10 * 1024 * 1024;
const router = express.Router();

async function ensureStorage() {
    await mkdir(imageDir, { recursive: true });
    const fallbackPath = path.join(imageDir, "fallback.svg");
    try {
        await access(fallbackPath);
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
        await writeFile(fallbackPath, fallbackSvg, { flag: "wx" });
    }
}

await ensureStorage();

export function socialCors(req, res, next) {
    const origin = req.get("Origin");
    if (origin && !allowedOrigins.has(origin)) {
        return res.status(403).send("Origin is not allowed.");
    }

    if (origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.vary("Origin");
    }
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type, Authorization");
    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }
    return next();
}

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
    const imageFile = path.basename(typeof post.imageFile === "string" ? post.imageFile : "fallback.svg");
    return {
        id: String(post.id),
        label: String(post.label),
        alt: String(post.alt),
        permalink: post.permalink,
        imageUrl: `${publicApiOrigin}/uploads/social/${encodeURIComponent(imageFile)}`
    };
}

async function readPosts() {
    try {
        const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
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
    } catch (error) {
        if (error.code === "ENOENT") {
            return fallbackPosts.map(publicPost);
        }
        throw error;
    }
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

async function cacheImage(sourceUrl, mediaId) {
    if (!isTrustedInstagramMediaUrl(sourceUrl)) {
        throw new Error("Instagram returned an unsupported image host.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    
    try {
        const response = await fetch(sourceUrl, { redirect: "error", signal: controller.signal });
        if (!response.ok) {
            throw new Error(`Instagram image download returned HTTP ${response.status}.`);
        }

        const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const extension = allowedImageTypes.get(contentType);
        if (!extension) {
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
        const fileName = `${createHash("sha256").update(mediaId).digest("hex").slice(0, 24)}.${extension}`;
        await writeFile(path.join(imageDir, fileName), image);
        return fileName;
    } finally {
        clearTimeout(timeout);
    }
}

async function syncPosts() {
    if (!/^v\d+\.\d+$/.test(graphVersion || "") || !/^\d+$/.test(instagramUserId || "") || !instagramAccessToken) {
        throw new Error("Instagram Graph API credentials are not configured.");
    }

    const graphUrl = new URL(`https://graph.facebook.com/${graphVersion}/${instagramUserId}/media`);
    graphUrl.searchParams.set("fields", "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp");
    graphUrl.searchParams.set("limit", "20");
    graphUrl.searchParams.set("access_token", instagramAccessToken);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    
    let response, payload;
    try {
        response = await fetch(graphUrl, { redirect: "error", signal: controller.signal });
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
        let imageFile = "fallback.svg";
        try {
            imageFile = await cacheImage(imageSource, media.id);
        } catch (error) {
            console.error(`Could not cache Instagram media ${media.id}: ${error.message}`);
        }

        posts.push({
            id: media.id,
            label,
            alt,
            permalink: media.permalink,
            imageFile
        });
    }

    const temporaryManifest = `${manifestPath}.tmp`;
    await writeFile(temporaryManifest, JSON.stringify(posts, null, 2));
    await rename(temporaryManifest, manifestPath);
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

router.get("/social-posts", async (req, res, next) => {
    try {
        res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        res.json(await readPosts());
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

    try {
        const posts = await syncPosts();
        return res.json({ synced: posts.length, posts });
    } catch (error) {
        console.error(`Instagram post sync failed: ${error.message}`);
        return res.status(502).json({ error: "Instagram post sync failed." });
    }
});

export const socialPostsRouter = router;
export const socialImageDirectory = imageDir;

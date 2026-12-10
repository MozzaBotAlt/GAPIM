import express from "express";

const frontendUrl = new URL(
  process.env.LVM_FRONTEND_URL || "https://lvm-psi.vercel.app/",
);
if (
  frontendUrl.protocol !== "https:" ||
  frontendUrl.username ||
  frontendUrl.password ||
  frontendUrl.search ||
  frontendUrl.hash
) {
  throw new Error("LVM_FRONTEND_URL must be an HTTPS URL without credentials, query, or fragment.");
}

const router = express.Router();

router.use((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.set("Allow", "GET, HEAD");
    return res.status(405).send("Method not allowed");
  }

  const requestedUrl = new URL(req.url, "http://localhost");
  const targetUrl = new URL(frontendUrl);
  const basePath = frontendUrl.pathname.replace(/\/+$/, "");
  targetUrl.pathname = `${basePath}${requestedUrl.pathname}`;
  targetUrl.search = requestedUrl.search;

  return res.redirect(302, targetUrl.toString());
});

export default router;

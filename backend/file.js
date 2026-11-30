const express = require("express");
const app = express();

// Uses Vercel's deployment ID so cold starts don't cause false reloads
const DEPLOYMENT_ID = process.env.VERCEL_DEPLOYMENT_ID || "v1";

app.get("/api/version", function (req, res) {
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  res.status(200).json({ version: DEPLOYMENT_ID });
});

module.exports = apps;

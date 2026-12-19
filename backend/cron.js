import cron from "node-cron";

export async function triggerRenderDeploy({ serviceId, apiKey, fetchImpl = fetch }) {
  if (!/^srv-[a-zA-Z0-9]+$/.test(serviceId || "") || !apiKey) {
    throw new Error("Render deployment requires a valid RENDER_SERVICE_ID and RENDER_API_KEY.");
  }
  const response = await fetchImpl(
    `https://api.render.com/v1/services/${serviceId}/deploys`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ clearCache: "clear" }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    },
  );
  if (!response.ok) {
    throw new Error(`Render deploy request failed with HTTP ${response.status}.`);
  }
}

export function startCronJobs() {
  if (process.env.RENDER_AUTO_DEPLOY !== "true") {
    console.info("Scheduled Render deployments are disabled.");
    return;
  }
  const serviceId = process.env.RENDER_SERVICE_ID;
  const apiKey = process.env.RENDER_API_KEY;
  if (!/^srv-[a-zA-Z0-9]+$/.test(serviceId || "") || !apiKey) {
    throw new Error("RENDER_AUTO_DEPLOY requires RENDER_SERVICE_ID and RENDER_API_KEY.");
  }
  cron.schedule("0 22,23,0,1,2 * * *", async () => {
    try {
      await triggerRenderDeploy({ serviceId, apiKey });
      console.info("Render cache-clear deployment requested.");
    } catch (error) {
      console.error("Scheduled Render deployment failed:", error.message);
    }
  }, { timezone: "Asia/Kuala_Lumpur", noOverlap: true });
}

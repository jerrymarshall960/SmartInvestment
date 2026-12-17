// Vercel serverless function: receives Paystack webhooks and forwards them
// to the Appwrite function, which verifies the signature and credits the wallet.
export const config = { api: { bodyParser: false } };

const APPWRITE_ENDPOINT = "https://fra.cloud.appwrite.io/v1";
const APPWRITE_PROJECT = "6b2233ac003c4730c4e7";
const FUNCTION_ID = "chuma-api";

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const raw = await readRawBody(req);
  const sig = req.headers["x-paystack-signature"] || "";

  try {
    const r = await fetch(`${APPWRITE_ENDPOINT}/functions/${FUNCTION_ID}/executions`, {
      method: "POST",
      headers: {
        "X-Appwrite-Project": APPWRITE_PROJECT,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        async: false,
        path: "/wallet/deposit/webhook",
        method: "POST",
        body: raw,
        headers: { "x-paystack-signature": sig },
      }),
    });
    const exec = await r.json().catch(() => ({}));
    const fnStatus = Number(exec.responseStatusCode) || 0;
    let fnBody = {};
    try { fnBody = JSON.parse(exec.responseBody || "{}"); } catch (e) {}
    if (!r.ok || fnStatus < 200 || fnStatus >= 300) {
      res.status(fnStatus || 502).json({ error: "Backend error", status: fnStatus, detail: fnBody });
      return;
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Proxy error", message: String(e && e.message) });
  }
}

const upstreamOrigin = "https://trefil-os-git-codex-finance-preview-administrativo914.vercel.app";
const allowedOrigins = new Set([
  "https://www.trefielectric.com",
  "https://trefielectric.com",
  "https://project-kmpca.vercel.app",
  upstreamOrigin,
  "http://localhost:3000",
]);

module.exports = async function handler(request, response) {
  const origin = request.headers.origin ?? "";
  if (!allowedOrigins.has(origin)) {
    response.status(403).json({ code: "not_allowed" });
    return;
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ code: "method_not_allowed" });
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const authorization = request.headers.authorization;
  if (!url || !publishableKey || request.headers.apikey !== publishableKey || !authorization) {
    response.status(401).json({ code: "not_allowed" });
    return;
  }

  let body;
  try {
    body = typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {});
    if (Buffer.byteLength(body, "utf8") > 32_000) {
      response.status(413).json({ code: "request_too_large" });
      return;
    }
    JSON.parse(body);
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "kifmqoolaerepvlzrqnk.supabase.co" || parsed.pathname !== "/") {
      response.status(500).json({ code: "unavailable" });
      return;
    }
  } catch {
    response.status(400).json({ code: "invalid_request" });
    return;
  }

  try {
    const upstream = await fetch(`${url}/functions/v1/workforce-invite`, {
      method: "POST",
      headers: {
        Authorization: authorization,
        apikey: publishableKey,
        "Content-Type": "application/json",
        Origin: upstreamOrigin,
      },
      body,
      cache: "no-store",
    });
    const result = await upstream.text();
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", upstream.headers.get("content-type") ?? "application/json");
    response.status(upstream.status).send(result);
  } catch {
    response.status(502).json({ code: "upstream_unavailable" });
  }
}

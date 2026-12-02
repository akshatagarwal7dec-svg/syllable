// Proxy to the Anthropic Messages API. Key lives only in Vercel env ANTHROPIC_API_KEY.
const ALLOWED_MODELS = ["claude-sonnet-5-5", "claude-haiku-5-5"];
const MAX_TOKENS_CAP = 4000;
const MAX_USES_CAP = 5;
const WEB_SEARCH_TYPE = "web_search_20250305";

function validateTools(tools) {
  if (tools === undefined) return null;
  if (!Array.isArray(tools)) return "tools must be an array";
  for (const t of tools) {
    if (!t || t.type !== WEB_SEARCH_TYPE || t.name !== "web_search") {
      return "only the web_search tool is allowed";
    }
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "POST only" });
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY is not set on the server" });
  }

  const body = typeof req.body === "string" ? safeParse(req.body) : req.body;
  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "invalid JSON body" });
  }
  const { model, system, messages, max_tokens, tools } = body;

  if (!ALLOWED_MODELS.includes(model)) {
    return res.status(400).json({ error: `model must be one of: ${ALLOWED_MODELS.join(", ")}` });
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages must be a non-empty array" });
  }
  const toolErr = validateTools(tools);
  if (toolErr) return res.status(400).json({ error: toolErr });

  const payload = {
    model,
    messages,
    max_tokens: Math.min(Number(max_tokens) || 1024, MAX_TOKENS_CAP),
  };
  if (system !== undefined) payload.system = system;
  if (typeof body.temperature === "number") payload.temperature = Math.min(Math.max(body.temperature, 0), 1);
  if (tools) {
    payload.tools = tools.map((t) => {
      const out = {
        type: t.type,
        name: t.name,
        max_uses: Math.min(Math.max(Number(t.max_uses) || 1, 1), MAX_USES_CAP),
      };
      if (Array.isArray(t.allowed_domains)) out.allowed_domains = t.allowed_domains;
      if (Array.isArray(t.blocked_domains)) out.blocked_domains = t.blocked_domains;
      return out;
    });
  }

  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const text = await upstream.text();
    const data = safeParse(text);
    if (!upstream.ok) {
      const msg = data?.error?.message || text.slice(0, 500);
      return res.status(upstream.status).json({ error: msg });
    }
    return res.status(200).json(data);
  } catch (e) {
    return res.status(502).json({ error: `upstream request failed: ${e.message}` });
  }
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

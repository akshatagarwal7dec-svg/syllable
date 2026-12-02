// Wikipedia + OpenAlex search. Never invents results: on failure returns {error, results: []}.
const UA = "LaunchReceipts-RTY/0.1";
const TEXT_CAP = 6000;

async function getJson(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, accept: "application/json" } });
  if (!r.ok) throw new Error(`${new URL(url).host} responded ${r.status}`);
  return r.json();
}

export async function searchWikipedia(q, limit = 5) {
  const base = "https://en.wikipedia.org/w/api.php";
  const s = await getJson(
    `${base}?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${limit}&format=json`
  );
  const hits = s?.query?.search || [];
  const results = [];
  for (const h of hits) {
    const d = await getJson(
      `${base}?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(h.title)}&format=json`
    );
    const page = Object.values(d?.query?.pages || {})[0];
    results.push({
      id: `wikipedia:${h.pageid}`,
      source: "wikipedia",
      title: h.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
      text: (page?.extract || "").slice(0, TEXT_CAP),
    });
  }
  return results;
}

function rebuildAbstract(inv) {
  if (!inv || typeof inv !== "object") return "";
  const words = [];
  for (const [word, positions] of Object.entries(inv)) {
    for (const p of positions) words[p] = word;
  }
  return words.filter((w) => w !== undefined).join(" ");
}

export async function searchOpenAlex(q, limit = 5) {
  const d = await getJson(
    `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${limit}&filter=has_abstract:true`
  );
  return (d?.results || []).map((w) => ({
    id: w.id,
    source: "openalex",
    title: w.title || w.display_name || "unknown",
    url: w.doi || w.id,
    year: w.publication_year ?? null,
    citations: w.cited_by_count ?? null,
    venue: w.primary_location?.source?.display_name ?? null,
    is_retracted: w.is_retracted ?? null,
    funders: Array.isArray(w.grants) && w.grants.length
      ? [...new Set(w.grants.map((g) => g.funder_display_name).filter(Boolean))]
      : null,
    text: rebuildAbstract(w.abstract_inverted_index).slice(0, TEXT_CAP),
  }));
}

export default async function handler(req, res) {
  const { source, q } = req.query || {};
  const limit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 5, 1), 10);
  if (!q) return res.status(400).json({ error: "q is required", results: [] });
  if (source !== "wikipedia" && source !== "openalex") {
    return res.status(400).json({ error: "source must be wikipedia or openalex", results: [] });
  }
  try {
    const results =
      source === "wikipedia" ? await searchWikipedia(q, limit) : await searchOpenAlex(q, limit);
    return res.status(200).json({ results });
  } catch (e) {
    return res.status(502).json({ error: e.message, results: [] });
  }
}

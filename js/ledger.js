// Evidence ledger: built by CODE from the API's citation objects. The model never makes evidence.
export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

// page_age by URL, from web_search_tool_result blocks
function pageAges(content) {
  const ages = new Map();
  for (const b of content || []) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const r of b.content) {
        if (r && r.url) ages.set(r.url, r.page_age ?? null);
      }
    }
  }
  return ages;
}

// content: array of response content blocks. ledger: existing Evidence[] (used to number IDs).
// Returns the NEW Evidence items. IDs are assigned here, e.g. "L3-E4".
export function buildEvidence(content, lens, role, ledger = []) {
  const ages = pageAges(content);
  let n = ledger.filter((e) => e.lens === lens).length;
  const out = [];
  for (const b of content || []) {
    if (b.type !== "text" || !Array.isArray(b.citations)) continue;
    const seen = new Set();
    const citations = [];
    for (const c of b.citations) {
      if (c.type !== "web_search_result_location") continue;
      const key = c.url + "|" + c.cited_text;
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({
        url: c.url,
        domain: domainOf(c.url),
        title: c.title || "",
        cited_text: c.cited_text || "",
        page_age: ages.has(c.url) ? ages.get(c.url) : null,
      });
    }
    if (citations.length === 0) continue; // text without citations is NOT evidence
    n += 1;
    out.push({ id: `${lens}-E${n}`, lens, role, text: b.text, citations });
  }
  return out;
}

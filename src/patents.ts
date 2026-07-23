// Fetch and parse a patent's full detail from Google Patents (no API key needed).
// The site only lists title + number; this returns abstract, inventors, assignee,
// dates, and claims. KV-cached because published patents don't change.

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export interface PatentDetail {
  publication_number: string;
  title: string;
  abstract: string;
  inventors: string[];
  assignee: string;
  filing_date: string;
  publication_date: string;
  claims: string;
  claims_truncated: boolean;
  source_url: string;
}

function stripTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function metaAll(html: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(
    `<meta[^>]*name=["']${name}["'][^>]*content=["']([^"']*)["']`,
    "gi"
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.push(m[1]);
  // Also match the reversed attribute order (content before name).
  const re2 = new RegExp(
    `<meta[^>]*content=["']([^"']*)["'][^>]*name=["']${name}["']`,
    "gi"
  );
  while ((m = re2.exec(html))) out.push(m[1]);
  return [...new Set(out.map((s) => s.trim()).filter(Boolean))];
}

function section(html: string, itemprop: string): string | null {
  const re = new RegExp(
    `<section[^>]*itemprop=["']${itemprop}["'][^>]*>([\\s\\S]*?)</section>`,
    "i"
  );
  const m = re.exec(html);
  return m ? m[1] : null;
}

const CLAIMS_CAP = 7000;

export async function fetchPatent(
  num: string,
  cache?: KVNamespace
): Promise<PatentDetail> {
  const cacheKey = `patent:${num}`;
  if (cache) {
    const hit = await cache.get(cacheKey, "json");
    if (hit) return hit as PatentDetail;
  }

  const url = `https://patents.google.com/patent/${num}/en`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
  });
  if (!res.ok) {
    throw new Error(
      `Google Patents returned HTTP ${res.status} for ${num}. The publication number may be wrong, or the source is temporarily unavailable.`
    );
  }
  const html = await res.text();

  const title =
    metaAll(html, "DC.title")[0] ||
    (/<h1[^>]*id=["']title["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] &&
      stripTags(/<h1[^>]*id=["']title["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html)![1])) ||
    num;

  // Inventors: DC.contributor meta tags are per-person; assignee shows up as a
  // contributor too, so prefer the itemprop-scoped list when present.
  let inventors = metaAll(html, "DC.contributor");
  const abstractHtml = section(html, "abstract");
  const abstract = abstractHtml
    ? stripTags(abstractHtml)
    : metaAll(html, "description")[0] || "";

  const assigneeMatch =
    /itemprop=["']assigneeCurrent["'][^>]*>([\s\S]*?)<\/(?:dd|span)>/i.exec(html) ||
    /itemprop=["']assigneeOriginal["'][^>]*>([\s\S]*?)<\/(?:dd|span)>/i.exec(html);
  const assignee = assigneeMatch ? stripTags(assigneeMatch[1]) : "";
  // If assignee slipped into the contributor list, drop it from inventors.
  if (assignee) inventors = inventors.filter((i) => i !== assignee);

  const filing_date =
    /itemprop=["']filingDate["'][^>]*>([\s\S]*?)<\/time>/i.exec(html)?.[1]?.trim() ||
    metaAll(html, "DC.date")[0] ||
    "";
  const publication_date =
    /itemprop=["']publicationDate["'][^>]*>([\s\S]*?)<\/time>/i.exec(html)?.[1]?.trim() || "";

  const claimsHtml = section(html, "claims");
  let claims = claimsHtml ? stripTags(claimsHtml) : "";
  let claims_truncated = false;
  if (claims.length > CLAIMS_CAP) {
    claims = claims.slice(0, CLAIMS_CAP);
    claims_truncated = true;
  }

  const detail: PatentDetail = {
    publication_number: num,
    title: stripTags(title),
    abstract,
    inventors,
    assignee,
    filing_date,
    publication_date,
    claims,
    claims_truncated,
    source_url: url,
  };

  if (cache) {
    // 30-day cache; patents are static once published.
    await cache.put(cacheKey, JSON.stringify(detail), { expirationTtl: 2592000 });
  }
  return detail;
}

export function formatPatent(d: PatentDetail): string {
  const lines = [
    `# ${d.title}`,
    `Publication: ${d.publication_number}`,
    d.assignee ? `Assignee: ${d.assignee}` : "",
    d.inventors.length ? `Inventors: ${d.inventors.join(", ")}` : "",
    d.filing_date ? `Filed: ${d.filing_date}` : "",
    d.publication_date ? `Published: ${d.publication_date}` : "",
    "",
    "## Abstract",
    d.abstract || "(not found)",
    "",
    "## Claims",
    d.claims || "(claims not found on the source page)",
    d.claims_truncated ? `\n…[claims truncated; see ${d.source_url}]` : "",
    "",
    `Source: ${d.source_url}`,
  ];
  return lines.filter((l) => l !== "").join("\n");
}

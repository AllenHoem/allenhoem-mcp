// Allen's known media — the enrichment corpus the site itself does not host.
// Lets any MCP client discover what get_patent / get_youtube_transcript can fetch.

export interface PatentRef {
  publication_number: string; // normalized, e.g. US20250086403A1
  title: string;
  filed: string;
}

export interface VideoRef {
  video_id: string;
  title: string;
  venue: string;
}

export const PATENTS: PatentRef[] = [
  {
    publication_number: "US20250086403A1",
    title:
      "Machine Learning Generation and Refinement of Group Messaging in a Database System via Generative Language Modeling",
    filed: "2024-01-23",
  },
  {
    publication_number: "US20240303280A1",
    title: "Techniques for Automatic Subject Line Generation",
    filed: "2023-05",
  },
];

export const VIDEOS: VideoRef[] = [
  { video_id: "3M9gTqC3jsU", title: "Marketing Cloud Transactional Messaging API", venue: "SFMCDG" },
  { video_id: "vTru8HmuIro", title: "Transactional Messaging & Event Notification Service APIs", venue: "TrailheaDX 2019" },
  { video_id: "50TYYaf7uaU", title: "Marketing Cloud Engagement — MCP Server demo", venue: "Salesforce" },
  { video_id: "g97jZvJtX_8", title: "Campaign Creation Agent demo", venue: "Salesforce" },
  { video_id: "FxbZOEJLaKg", title: "Einstein Copy Insights demo", venue: "Salesforce" },
  { video_id: "-MhnlR6eBPA", title: "Marketing Goals Agent demo", venue: "Salesforce" },
];

// Accepts a bare id, a full watch URL, youtu.be short link, or an id with a
// leading dash; returns the 11-char video id or null.
export function parseVideoId(input: string): string | null {
  const s = input.trim();
  const known = VIDEOS.find((v) => v.video_id === s);
  if (known) return known.video_id;
  const idRe = /^[A-Za-z0-9_-]{11}$/;
  if (idRe.test(s)) return s;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    const v = u.searchParams.get("v");
    if (v && idRe.test(v)) return v;
    const parts = u.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1];
    if (last && idRe.test(last)) return last;
  } catch {
    /* not a URL */
  }
  return null;
}

// Normalize a patent publication number to the Google Patents form: US<digits>A1,
// dropping spaces, slashes, hyphens, and the "US " prefix variations.
export function normalizePatentNumber(input: string): string {
  let s = input.trim().toUpperCase().replace(/[\s/,-]/g, "");
  if (!s.startsWith("US")) s = "US" + s;
  return s;
}

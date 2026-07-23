// Fetch a YouTube video's transcript from a Cloudflare Worker, no API key.
// Reads the caption track list out of the watch page's ytInitialPlayerResponse,
// then fetches the timedtext JSON. KV-cached; fails with a clear message when a
// video has captions disabled or YouTube throttles the request.

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const TRANSCRIPT_CAP = 12000;

export interface Transcript {
  video_id: string;
  language: string;
  auto_generated: boolean;
  text: string;
  truncated: boolean;
  source_url: string;
}

// YouTube's InnerTube player API — the captionTracks live under
// captions.playerCaptionsTracklistRenderer. Cloud/datacenter IPs get 429'd on the
// watch-page HTML far more than on these client APIs, and the ANDROID client is the
// most tolerant, so we try ANDROID → WEB → watch-page scrape in order.
// YouTube's public web InnerTube key (the `AIza…` value embedded in youtube.com's
// own watch-page HTML — not a private credential). Left blank so this public repo
// carries no key-shaped literal; supply it via env when reviving this deferred tool.
const INNERTUBE_KEY = ""; // e.g. env.YOUTUBE_INNERTUBE_KEY
const CLIENTS = [
  {
    name: "ANDROID",
    ua: "com.google.android.youtube/19.09.37 (Linux; U; Android 14) gzip",
    context: { client: { clientName: "ANDROID", clientVersion: "19.09.37", hl: "en" } },
  },
  {
    name: "WEB",
    ua: UA,
    context: { client: { clientName: "WEB", clientVersion: "2.20240726.00.00", hl: "en" } },
  },
];

async function playerViaInnertube(videoId: string): Promise<any | null> {
  for (const c of CLIENTS) {
    try {
      const res = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_KEY}&prettyPrint=false`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": c.ua },
          body: JSON.stringify({ context: c.context, videoId }),
        }
      );
      if (!res.ok) continue;
      const data: any = await res.json();
      if (data?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length)
        return data;
    } catch {
      /* try next client */
    }
  }
  return null;
}

// Extract a balanced JSON object that follows a marker like
// "ytInitialPlayerResponse =".
function extractJsonAfter(html: string, marker: string): any | null {
  const start = html.indexOf(marker);
  if (start === -1) return null;
  let i = html.indexOf("{", start);
  if (i === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = i; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(i, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function playerViaWatchPage(videoId: string): Promise<any | null> {
  const page = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    headers: {
      "User-Agent": UA,
      "Accept-Language": "en-US,en;q=0.9",
      Cookie: "CONSENT=YES+1",
    },
  });
  if (!page.ok) return null;
  return extractJsonAfter(await page.text(), "ytInitialPlayerResponse");
}

export async function fetchTranscript(
  videoId: string,
  lang = "en",
  cache?: KVNamespace
): Promise<Transcript> {
  const cacheKey = `yt:${videoId}:${lang}`;
  if (cache) {
    const hit = await cache.get(cacheKey, "json");
    if (hit) return hit as Transcript;
  }

  const player =
    (await playerViaInnertube(videoId)) || (await playerViaWatchPage(videoId));
  const tracks =
    player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!tracks || tracks.length === 0) {
    throw new Error(
      `Couldn't retrieve captions for ${videoId} — the video may have captions disabled, or YouTube is throttling automated requests from this server. Try again shortly.`
    );
  }

  // Prefer requested language + manual captions; fall back to first available.
  const pick =
    tracks.find((t: any) => t.languageCode === lang && t.kind !== "asr") ||
    tracks.find((t: any) => t.languageCode === lang) ||
    tracks.find((t: any) => t.kind !== "asr") ||
    tracks[0];

  const ttUrl = `${pick.baseUrl}&fmt=json3`;
  const tt = await fetch(ttUrl, { headers: { "User-Agent": UA } });
  if (!tt.ok) {
    throw new Error(`Failed to fetch caption track (HTTP ${tt.status}).`);
  }
  const data: any = await tt.json();
  const parts: string[] = [];
  for (const ev of data.events || []) {
    if (!ev.segs) continue;
    for (const seg of ev.segs) if (seg.utf8) parts.push(seg.utf8);
  }
  let text = parts.join("").replace(/\n+/g, " ").replace(/\s+/g, " ").trim();
  let truncated = false;
  if (text.length > TRANSCRIPT_CAP) {
    text = text.slice(0, TRANSCRIPT_CAP);
    truncated = true;
  }

  const out: Transcript = {
    video_id: videoId,
    language: pick.languageCode || lang,
    auto_generated: pick.kind === "asr",
    text,
    truncated,
    source_url: `https://www.youtube.com/watch?v=${videoId}`,
  };
  if (cache) {
    await cache.put(cacheKey, JSON.stringify(out), { expirationTtl: 604800 }); // 7d
  }
  return out;
}

export function formatTranscript(t: Transcript): string {
  return [
    `Transcript for https://www.youtube.com/watch?v=${t.video_id}`,
    `Language: ${t.language}${t.auto_generated ? " (auto-generated)" : ""}`,
    "",
    t.text,
    t.truncated ? `\n…[truncated at ${TRANSCRIPT_CAP} chars]` : "",
  ].join("\n");
}

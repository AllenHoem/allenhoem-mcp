// allenhoem-mcp — a remote MCP server exposing tools that enrich Allen Hoem's
// professional record beyond what allenhoem.com hosts: full patent detail,
// YouTube talk transcripts, a media index, and a contact channel.
// Usable by any MCP client (Claude Desktop, ChatGPT, Slack) and by the website
// panel via Anthropic's MCP connector.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { z } from "zod";
import { PATENTS, VIDEOS, normalizePatentNumber } from "./media";
import { fetchPatent, formatPatent } from "./patents";
// get_youtube_transcript is deferred: YouTube's 2026 poToken gate makes reliable
// live extraction from a Worker infeasible. src/youtube.ts is kept for when we
// wire a transcript provider or pre-baked store. See README "Deferred".

export interface Env {
  ALLENHOEM_MCP: DurableObjectNamespace;
  CACHE: KVNamespace;
  ADMIN_TOKEN?: string;
}

const CONTACT_DAILY_CAP = 50;

async function logToolUse(env: Env, tool: string, meta: Record<string, unknown>) {
  const ts = Date.now();
  try {
    await env.CACHE.put(
      `toollog:${ts}:${tool}`,
      JSON.stringify({ ts, tool, ...meta }),
      { expirationTtl: 7776000 } // 90d
    );
    const dayKey = `toolcount:${new Date(ts).toISOString().slice(0, 10)}:${tool}`;
    const cur = Number((await env.CACHE.get(dayKey)) || 0);
    await env.CACHE.put(dayKey, String(cur + 1), { expirationTtl: 7776000 });
  } catch {
    /* logging must never break a tool call */
  }
}

export class AllenHoemMCP extends McpAgent<Env> {
  server = new McpServer({
    name: "allenhoem",
    version: "1.0.0",
  });

  async init() {
    const env = this.env;

    this.server.registerTool(
      "list_allen_media",
      {
        description:
          "List Allen Hoem's patents (fetchable in full via get_patent) and his public talk/demo videos with watch links. Call this to discover valid inputs for get_patent.",
        inputSchema: {},
      },
      async () => {
        await logToolUse(env, "list_allen_media", {});
        const patents = PATENTS.map(
          (p) => `- ${p.publication_number} — ${p.title} (filed ${p.filed})`
        ).join("\n");
        const videos = VIDEOS.map(
          (v) => `- ${v.title} (${v.venue}): https://www.youtube.com/watch?v=${v.video_id}`
        ).join("\n");
        return {
          content: [
            {
              type: "text",
              text: `Patents (use with get_patent):\n${patents}\n\nTalks & demo videos:\n${videos}`,
            },
          ],
        };
      }
    );

    this.server.registerTool(
      "get_patent",
      {
        description:
          "Fetch full detail for a patent — abstract, inventors, assignee, dates, and claims — from Google Patents. Use for Allen Hoem's patents or any US publication number. Input the publication number (e.g. US20250086403A1).",
        inputSchema: {
          publication_number: z
            .string()
            .describe("US patent publication number, e.g. US20250086403A1"),
        },
      },
      async ({ publication_number }) => {
        const num = normalizePatentNumber(publication_number);
        await logToolUse(env, "get_patent", { publication_number: num });
        try {
          const detail = await fetchPatent(num, env.CACHE);
          return { content: [{ type: "text", text: formatPatent(detail) }] };
        } catch (e: any) {
          return {
            content: [{ type: "text", text: `Could not fetch patent ${num}: ${e.message}` }],
            isError: true,
          };
        }
      }
    );

    this.server.registerTool(
      "send_contact_request",
      {
        description:
          "Send Allen Hoem a message on the sender's behalf — for recruiting, consulting, speaking, or other professional outreach. Confirm the details with the user before calling. Allen reviews these and follows up by email.",
        inputSchema: {
          name: z.string().describe("Sender's name"),
          email: z.string().describe("Sender's email so Allen can reply"),
          message: z.string().describe("The message to Allen"),
          intent: z
            .enum(["recruiting", "consulting", "speaking", "other"])
            .default("other")
            .describe("Reason for reaching out"),
        },
      },
      async ({ name, email, message, intent }) => {
        const day = new Date().toISOString().slice(0, 10);
        const capKey = `contactcount:${day}`;
        const count = Number((await env.CACHE.get(capKey)) || 0);
        if (count >= CONTACT_DAILY_CAP) {
          return {
            content: [
              {
                type: "text",
                text: "The contact channel is at capacity for today. Please email allen.hoem@gmail.com directly.",
              },
            ],
            isError: true,
          };
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          return {
            content: [{ type: "text", text: `That doesn't look like a valid email: ${email}` }],
            isError: true,
          };
        }
        const ts = Date.now();
        const record = { ts, name, email, message: message.slice(0, 2000), intent };
        await env.CACHE.put(`contact:${ts}`, JSON.stringify(record), {
          expirationTtl: 31536000, // 1y
        });
        await env.CACHE.put(capKey, String(count + 1), { expirationTtl: 172800 });
        await logToolUse(env, "send_contact_request", { intent });
        return {
          content: [
            {
              type: "text",
              text: `Thanks, ${name} — your message was logged and Allen will follow up at ${email}. You can also reach him directly at allen.hoem@gmail.com.`,
            },
          ],
        };
      }
    );
  }
}

function cors(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    ...extra,
  };
}

const INFO = `allenhoem-mcp — Model Context Protocol server for Allen R. Hoem.

Tools:
  • list_allen_media          — discover Allen's patents and talk videos
  • get_patent                — full patent detail from Google Patents
  • send_contact_request      — leave Allen a message

Connect (Streamable HTTP):  https://<this-host>/mcp
Legacy SSE:                  https://<this-host>/sse

Add to Claude Desktop, ChatGPT, or any MCP client using the /mcp URL.
Built by Allen on Claude + Cloudflare Workers.
`;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors() });
    }

    if (url.pathname === "/" || url.pathname === "") {
      return new Response(INFO, {
        headers: { "Content-Type": "text/plain; charset=utf-8", ...cors() },
      });
    }

    // Admin: review contact requests. Requires ?token=<ADMIN_TOKEN>.
    if (url.pathname === "/admin/contacts") {
      if (!env.ADMIN_TOKEN) return new Response("admin disabled", { status: 503 });
      if (url.searchParams.get("token") !== env.ADMIN_TOKEN)
        return new Response("unauthorized", { status: 401 });
      const list = await env.CACHE.list({ prefix: "contact:" });
      const items = await Promise.all(
        list.keys.map((k) => env.CACHE.get(k.name, "json"))
      );
      items.sort((a: any, b: any) => (b?.ts || 0) - (a?.ts || 0));
      return new Response(JSON.stringify(items, null, 2), {
        headers: { "Content-Type": "application/json", ...cors() },
      });
    }

    if (url.pathname.startsWith("/mcp")) {
      return AllenHoemMCP.serve("/mcp", { binding: "ALLENHOEM_MCP" }).fetch(
        request,
        env,
        ctx
      );
    }
    if (url.pathname.startsWith("/sse")) {
      return AllenHoemMCP.serveSSE("/sse", { binding: "ALLENHOEM_MCP" }).fetch(
        request,
        env,
        ctx
      );
    }

    return new Response("Not found", { status: 404 });
  },
};

// End-to-end MCP client test against the deployed server.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const ENDPOINT = process.env.MCP_URL || "https://allenhoem-mcp.allenhoem.workers.dev/mcp";

const client = new Client({ name: "redteam-test", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(ENDPOINT)));

const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map((t) => t.name).join(", "));

async function call(name, args) {
  console.log(`\n===== ${name}(${JSON.stringify(args)}) =====`);
  try {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content || []).map((c) => c.text).join("\n");
    console.log(text.slice(0, 900));
    if (r.isError) console.log("[isError=true]");
  } catch (e) {
    console.log("ERROR:", String(e).slice(0, 200));
  }
}

await call("list_allen_media", {});
await call("get_patent", { publication_number: "US20250086403A1" });
await call("get_youtube_transcript", { video: "vTru8HmuIro" });

await client.close();

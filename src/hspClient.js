// Minimal MCP (Model Context Protocol) client over Streamable HTTP.
// Speaks plain JSON-RPC 2.0 POSTs — the same transport the official
// HSP Agentic Payment MCP server exposes — so the identical client
// code path is used for the live QA server and the local mock server.
//
// The client reads the server's tool list at connect time (tools/list)
// and refuses to continue if a required HSP tool is missing.

export class HspError extends Error {
  constructor(message, { status = null, body = null } = {}) {
    super(message);
    this.name = "HspError";
    this.status = status;
    this.body = body;
  }
}

export class HspClient {
  constructor(baseUrl, { name = "hsk-track2-agent", version = "0.1.0" } = {}) {
    this.baseUrl = baseUrl;
    this.clientInfo = { name, version };
    this.sessionId = null;
    this.nextId = 1;
    this.tools = new Map();
  }

  async #post(payload, { isNotification = false } = {}) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    let res;
    try {
      res = await fetch(this.baseUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new HspError(`Network error calling HSP MCP at ${this.baseUrl}: ${err.message}`);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const text = await res.text();
    if (!res.ok) {
      const snippet = text.slice(0, 200).replace(/\s+/g, " ");
      throw new HspError(
        `HSP MCP HTTP ${res.status} from ${this.baseUrl} — ${snippet}`,
        { status: res.status, body: snippet },
      );
    }
    if (isNotification || !text) return null;
    // Streamable HTTP may answer with JSON or with an SSE stream.
    if (res.headers.get("content-type")?.includes("text/event-stream")) {
      const dataLines = text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim());
      const last = dataLines[dataLines.length - 1];
      return last ? JSON.parse(last) : null;
    }
    return JSON.parse(text);
  }

  async #rpc(method, params = {}) {
    const id = this.nextId++;
    const out = await this.#post({ jsonrpc: "2.0", id, method, params });
    if (out?.error) {
      throw new HspError(`HSP MCP error in ${method}: ${JSON.stringify(out.error)}`);
    }
    return out?.result;
  }

  async connect() {
    const init = await this.#rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: this.clientInfo,
    });
    await this.#post(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { isNotification: true },
    );
    const listed = await this.#rpc("tools/list", {});
    for (const tool of listed?.tools || []) this.tools.set(tool.name, tool);
    return init;
  }

  requireTools(names) {
    const missing = names.filter((n) => !this.tools.has(n));
    if (missing.length) {
      throw new HspError(
        `HSP MCP server is missing required tools: ${missing.join(", ")}. ` +
          `Available: ${[...this.tools.keys()].join(", ") || "(none)"}`,
      );
    }
  }

  async callTool(name, args = {}) {
    const result = await this.#rpc("tools/call", { name, arguments: args });
    // MCP tool results carry content blocks; HSP returns JSON text.
    const textBlock = (result?.content || []).find((c) => c.type === "text");
    if (result?.isError) {
      throw new HspError(`HSP tool ${name} failed: ${textBlock?.text || "unknown error"}`);
    }
    if (textBlock) {
      try {
        return JSON.parse(textBlock.text);
      } catch {
        return { raw: textBlock.text };
      }
    }
    return result?.structuredContent || result;
  }
}

export const HSP_TOOLS = [
  "get_chain_config",
  "create_order",
  "prepare_payment",
  "finalize_payment",
  "submit_payment",
  "query_payment",
];

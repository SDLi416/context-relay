import type { CreateDropInput, DropFull, DropSummary } from "./types";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const SUPPORTED_PROTOCOL_VERSION = "2025-11-25";
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2025-06-18", SUPPORTED_PROTOCOL_VERSION]);

const TOOLS = [
  {
    name: "push_context",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      "Save a temporary conversation context or handoff note to the ephemeral relay so another AI agent can read it. Automatically expires after ttl_seconds and optionally burns after max_reads.",
    inputSchema: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description:
            "The full context, summary, code snippets, or conversation handoff in Markdown or plain text.",
        },
        title: {
          type: "string",
          description: "Short human-readable title for this context drop.",
        },
        source: {
          type: "string",
          description:
            "Originating agent or tool name (e.g. chatgpt, grok, gemini, antigravity, muse).",
        },
        summary: {
          type: "string",
          description: "Optional brief 1-3 sentence summary shown when listing active drops.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional short tags for grouping.",
        },
        ttl_seconds: {
          type: "integer",
          description:
            "Time-to-live in seconds before auto-deletion (default: 600 = 10 min, min: 30, max: 3600).",
        },
        max_reads: {
          type: "integer",
          description:
            "Optional burn-after-reading limit. Set to 1 for strict burn-after-reading, or omit for unlimited reads until TTL expires.",
        },
      },
      required: ["content"],
    },
  },
  {
    name: "list_contexts",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "List all currently active (non-expired) ephemeral context drops with their IDs, sources, titles, summaries, and remaining TTL. Does NOT trigger burn-after-reading.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "Optional filter by source agent name (e.g. grok, chatgpt, gemini).",
        },
        limit: {
          type: "integer",
          description: "Maximum number of drops to return (default: 20, max: 50).",
        },
      },
    },
  },
  {
    name: "pull_context",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    description:
      "Fetch a context drop by its short ID, or omit `id` (or pass `latest`) to fetch the most recent drop. Reading in `full` mode counts toward `max_reads` and burns the drop if the limit is reached.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Short drop ID (e.g. 'a7k9m2') or 'latest' (default).",
        },
        source: {
          type: "string",
          description: "When pulling 'latest', optionally filter by originating agent name.",
        },
        mode: {
          type: "string",
          enum: ["full", "summary"],
          description:
            "'full' returns the complete context (counts as a read); 'summary' peeks metadata without burning.",
        },
      },
    },
  },
  {
    name: "burn_context",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    description:
      "Immediately delete a specific context drop by ID, or pass 'all' to wipe every active drop in the relay.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The short drop ID to delete, or 'all' to purge everything.",
        },
      },
      required: ["id"],
    },
  },
];

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleToolCall(
  stub: DurableObjectStub,
  name: string,
  args: Record<string, unknown>
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  if (name === "push_context") {
    const payload: CreateDropInput = {
      content: String(args.content ?? ""),
      title: typeof args.title === "string" ? args.title : undefined,
      source: typeof args.source === "string" ? args.source : undefined,
      summary: typeof args.summary === "string" ? args.summary : undefined,
      tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
      ttl_seconds: typeof args.ttl_seconds === "number" ? args.ttl_seconds : undefined,
      max_reads: typeof args.max_reads === "number" ? args.max_reads : undefined,
    };

    const res = await stub.fetch("https://relay.internal/drops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as DropSummary & { error?: string };
    if (!res.ok) {
      return {
        isError: true,
        content: [{ type: "text", text: `Failed to push context: ${data.error || res.statusText}` }],
      };
    }

    const burnNote =
      data.max_reads !== null
        ? `Burn limit: ${data.max_reads} read(s)`
        : "Burn limit: unlimited until TTL expires";

    return {
      content: [
        {
          type: "text",
          text: [
            `Context pushed successfully.`,
            `- ID: ${data.id}`,
            `- Title: ${data.title}`,
            `- Source: ${data.source}`,
            `- Expires in: ${data.expires_in_seconds}s`,
            `- ${burnNote}`,
            ``,
            `Tell your next agent: "Pull context ${data.id} from context-relay"`,
          ].join("\n"),
        },
      ],
    };
  }

  if (name === "list_contexts") {
    const qs = new URLSearchParams();
    if (typeof args.source === "string" && args.source.trim()) {
      qs.set("source", args.source.trim());
    }
    if (typeof args.limit === "number") {
      qs.set("limit", String(args.limit));
    }
    const res = await stub.fetch(`https://relay.internal/drops?${qs.toString()}`);
    const data = (await res.json()) as { drops: DropSummary[] };
    if (!data.drops.length) {
      return {
        content: [{ type: "text", text: "No active context drops found in the relay." }],
      };
    }

    const lines = data.drops.map((d) => {
      const reads =
        d.max_reads !== null ? `${d.remaining_reads}/${d.max_reads} reads left` : `${d.read_count} reads`;
      return `- [${d.id}] (${d.source}) **${d.title}** — expires in ${d.expires_in_seconds}s | ${reads}\n  Summary: ${d.summary}`;
    });

    return {
      content: [
        {
          type: "text",
          text: `Active context drops (${data.drops.length}):\n\n${lines.join("\n\n")}`,
        },
      ],
    };
  }

  if (name === "pull_context") {
    const id = typeof args.id === "string" && args.id.trim() ? args.id.trim() : "latest";
    const mode = args.mode === "summary" ? "summary" : "full";
    const qs = new URLSearchParams({ mode });
    if (typeof args.source === "string" && args.source.trim()) {
      qs.set("source", args.source.trim());
    }

    const res = await stub.fetch(
      `https://relay.internal/drops/${encodeURIComponent(id)}?${qs.toString()}`
    );
    const data = (await res.json()) as Partial<DropFull> & { error?: string };
    if (!res.ok) {
      return {
        isError: true,
        content: [{ type: "text", text: data.error || "Context drop not found." }],
      };
    }

    if (mode === "summary") {
      return {
        content: [
          {
            type: "text",
            text: [
              `ID: ${data.id}`,
              `Source: ${data.source}`,
              `Title: ${data.title}`,
              `Expires in: ${data.expires_in_seconds}s`,
              `Summary: ${data.summary}`,
            ].join("\n"),
          },
        ],
      };
    }

    const footer = data.burned
      ? "\n\n---\n[Burned: this drop reached its max_reads limit and has been permanently deleted.]"
      : `\n\n---\n[ID: ${data.id} | Source: ${data.source} | Expires in: ${data.expires_in_seconds}s]`;

    return {
      content: [
        {
          type: "text",
          text: `# ${data.title}\n\n${data.content}${footer}`,
        },
      ],
    };
  }

  if (name === "burn_context") {
    const id = typeof args.id === "string" ? args.id.trim() : "";
    if (!id) {
      return {
        isError: true,
        content: [{ type: "text", text: "`id` is required (provide a drop ID or 'all')." }],
      };
    }
    const res = await stub.fetch(`https://relay.internal/drops/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const data = (await res.json()) as { deleted: number };
    return {
      content: [
        {
          type: "text",
          text: `Burned ${data.deleted} context drop(s) for target "${id}".`,
        },
      ],
    };
  }

  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  };
}

async function processRpcMessage(
  stub: DurableObjectStub,
  msg: JsonRpcRequest,
  oauthScope?: string
): Promise<Record<string, unknown> | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg?.id ?? null, -32600, "Invalid JSON-RPC 2.0 request.");
  }

  // Notifications have no `id` and expect no JSON-RPC response body
  const isNotification = msg.id === undefined;

  if (isNotification || msg.method.startsWith("notifications/")) {
    return null;
  }

  const id = msg.id ?? null;

  switch (msg.method) {
    case "initialize": {
      const clientVersion =
        typeof msg.params?.protocolVersion === "string"
          ? msg.params.protocolVersion
          : SUPPORTED_PROTOCOL_VERSION;
      return rpcResult(id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.has(clientVersion) ? clientVersion : SUPPORTED_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: "context-relay",
          version: "0.1.0",
        },
      });
    }

    case "ping":
      return rpcResult(id, {});

    case "tools/list":
      return rpcResult(id, { tools: oauthScope ? TOOLS.map(tool => ({
        ...tool,
        securitySchemes: [{ type: "oauth2", scopes: [oauthScope] }],
        _meta: { securitySchemes: [{ type: "oauth2", scopes: [oauthScope] }] },
      })) : TOOLS });

    case "tools/call": {
      const toolName = typeof msg.params?.name === "string" ? msg.params.name : "";
      const toolArgs =
        msg.params?.arguments && typeof msg.params.arguments === "object"
          ? (msg.params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        return rpcError(id, -32602, "Missing tool `name` in params.");
      }
      const result = await handleToolCall(stub, toolName, toolArgs);
      return rpcResult(id, result);
    }

    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcpRequest(
  request: Request,
  stub: DurableObjectStub,
  corsHeaders: Record<string, string>,
  oauthScope?: string
): Promise<Response> {
  if (request.method === "GET") {
    return new Response(
      JSON.stringify({
        error: "SSE streaming is not required; send JSON-RPC 2.0 requests via HTTP POST.",
      }),
      {
        status: 405,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
          Allow: "POST, DELETE, OPTIONS",
        },
      }
    );
  }

  if (request.method === "DELETE") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(
      JSON.stringify(rpcError(null, -32700, "Parse error: invalid JSON.")),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  if (Array.isArray(body)) {
    const responses = (
      await Promise.all(body.map((item) => processRpcMessage(stub, item as JsonRpcRequest, oauthScope)))
    ).filter((r): r is Record<string, unknown> => r !== null);

    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: corsHeaders });
    }
    return new Response(JSON.stringify(responses), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const result = await processRpcMessage(stub, body as JsonRpcRequest, oauthScope);
  if (result === null) {
    return new Response(null, { status: 202, headers: corsHeaders });
  }

  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

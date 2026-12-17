import { handleMcpRequest } from "./mcp";
import { handleOAuthRequest, isOAuthPath } from "./oauth";
import { ContextRelayDO } from "./relay-do";
import { QUICK_DROP_HTML } from "./ui";
import type { Env } from "./types";

export { ContextRelayDO };

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Relay-Token, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
};

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function extractToken(request: Request, pathToken?: string): string | null {
  if (pathToken) return pathToken;
  const auth = request.headers.get("Authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const headerToken = request.headers.get("X-Relay-Token");
  if (headerToken) return headerToken.trim();
  return null;
}

function authorize(request: Request, env: Env, pathToken?: string): Response | null {
  if (!env.RELAY_TOKEN || !env.RELAY_TOKEN.trim()) {
    return Response.json(
      {
        error:
          "RELAY_TOKEN is not configured. Run `npx wrangler secret put RELAY_TOKEN` (or set it in Cloudflare Dashboard).",
      },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  const provided = extractToken(request, pathToken);
  if (!provided || !timingSafeEqual(provided, env.RELAY_TOKEN.trim())) {
    return Response.json(
      { error: "Unauthorized. Provide a valid Bearer token or /mcp/<token> path." },
      { status: 401, headers: CORS_HEADERS }
    );
  }
  return null;
}

function getHubStub(env: Env): DurableObjectStub {
  const id = env.RELAY_HUB.idFromName("default-relay-hub");
  return env.RELAY_HUB.get(id);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // Reserved OAuth routes must never fall through to legacy URL-token auth.
    if (isOAuthPath(pathname)) {
      return handleOAuthRequest(request, env, ctx, CORS_HEADERS);
    }

    // Public health check
    if (pathname === "/health") {
      return Response.json(
        {
          ok: true,
          service: "context-relay",
          configured: Boolean(env.RELAY_TOKEN && env.RELAY_TOKEN.trim()),
        },
        { headers: CORS_HEADERS }
      );
    }

    // Minimal Quick-Drop Web UI (token is stored only in browser localStorage)
    if (pathname === "/" && request.method === "GET") {
      return new Response(QUICK_DROP_HTML, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    // Remote MCP endpoint: /mcp or /mcp/<token>
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
      const pathToken = pathname.startsWith("/mcp/")
        ? decodeURIComponent(pathname.slice("/mcp/".length))
        : undefined;
      const authErr = authorize(request, env, pathToken);
      if (authErr) return authErr;

      const stub = getHubStub(env);
      return handleMcpRequest(request, stub, CORS_HEADERS);
    }

    // REST API for browser extensions, curl, or the Quick-Drop Web UI
    if (pathname === "/api/drops" || pathname.startsWith("/api/drops/")) {
      const authErr = authorize(request, env);
      if (authErr) return authErr;

      const stub = getHubStub(env);
      const internalUrl = new URL(request.url);
      internalUrl.pathname = pathname.replace(/^\/api/, "");
      const res = await stub.fetch(new Request(internalUrl.toString(), request));
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(CORS_HEADERS)) {
        headers.set(k, v);
      }
      return new Response(res.body, { status: res.status, headers });
    }

    return Response.json({ error: "Not found" }, { status: 404, headers: CORS_HEADERS });
  },
};

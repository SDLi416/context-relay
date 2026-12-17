import { OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { handleMcpRequest } from "./mcp";
import type { Env } from "./types";

export const OAUTH_SCOPE = "relay:access";
const MCP_PATH = "/mcp/chatgpt";
const AUTHORIZE = "/oauth/authorize";
const TOKEN = "/oauth/token";
const REGISTER = "/oauth/register";
const OWNER = "relay-owner";

interface OAuthEnv extends Env {
  OAUTH_KV: KVNamespace;
  CHATGPT_OWNER_SECRET: string;
  OAUTH_PROVIDER: OAuthHelpers;
}

export function isOAuthPath(path: string): boolean {
  return path === MCP_PATH || path === AUTHORIZE || path === TOKEN ||
    path === REGISTER || path === "/.well-known/oauth-authorization-server" ||
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource" + MCP_PATH;
}

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function consentPage(invalid = false): Response {
  return html(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize Context Relay</title><h1>Authorize ChatGPT</h1>
<p>This is a private, single-owner relay. Approving gives the registered ChatGPT client access to list, read, create and delete ALL temporary contexts, including burn-after-reading drops.</p>
${invalid ? "<p>Incorrect owner secret.</p>" : ""}
<form method="post"><label>Relay owner secret <input type="password" name="owner_secret" required autocomplete="current-password"></label>
<button type="submit">Authorize relay access</button></form>
<p>Close this page to cancel. Never enter your ChatGPT password here.</p></html>`, invalid ? 403 : 200);
}

async function matchesSecret(value: string, expected: string): Promise<boolean> {
  // Compare fixed-length digests instead of branching on secret length.
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(value)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function allowedRedirect(value: string, exact?: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://chatgpt.com" && !url.username && !url.password &&
      !url.search && !url.hash &&
      (url.pathname === "/connector_platform_oauth_redirect" ||
        /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname)) &&
      (!exact || value === exact);
  } catch {
    return false;
  }
}

async function authorizeOwner(request: Request, env: OAuthEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== AUTHORIZE) return new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
    return html("Cross-origin authorization denied.", 403);
  }

  try {
    // The consent form posts to the current URL, retaining the original OAuth query.
    const auth = await env.OAUTH_PROVIDER.parseAuthRequest(new Request(url.toString()));
    if (!allowedRedirect(auth.redirectUri, env.CHATGPT_OAUTH_REDIRECT_URI) ||
        auth.responseType !== "code" || !auth.codeChallenge ||
        auth.codeChallengeMethod !== "S256") {
      return html("Only approved ChatGPT callbacks and S256 PKCE are supported.", 400);
    }
    if (auth.scope.some((scope) => scope !== OAUTH_SCOPE && scope !== "offline_access")) {
      return html("Unsupported scope.", 400);
    }
    if (request.method === "GET") return consentPage();
    if (!(request.headers.get("Content-Type") || "").startsWith("application/x-www-form-urlencoded")) {
      return html("Invalid consent form.", 400);
    }
    const form = await request.formData();
    const supplied = form.get("owner_secret");
    if (typeof supplied !== "string" || !await matchesSecret(supplied, env.CHATGPT_OWNER_SECRET)) {
      return consentPage(true);
    }
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: auth,
      userId: OWNER,
      metadata: { label: "Context Relay owner" },
      scope: [OAUTH_SCOPE],
      props: { owner: OWNER },
    });
    return new Response(null, { status: 303, headers: {
      Location: redirectTo, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    } });
  } catch {
    // Do not reflect OAuth parameters, credentials, or upstream exceptions.
    return html("Invalid or expired authorization request. Restart the connection in ChatGPT.", 400);
  }
}

export async function handleOAuthRequest(
  request: Request, env: Env, ctx: ExecutionContext, cors: Record<string, string>
): Promise<Response> {
  const configured = env.CHATGPT_MCP_URL;
  const secret = env.CHATGPT_OWNER_SECRET;
  if (!configured || !env.OAUTH_KV || !secret || secret.length < 32) {
    return Response.json({ error: "ChatGPT OAuth is not configured" }, { status: 503, headers: cors });
  }
  let resource: URL;
  try {
    resource = new URL(configured);
    if (resource.protocol !== "https:" || resource.pathname !== MCP_PATH ||
        resource.search || resource.hash || resource.username || resource.password ||
        resource.origin !== new URL(request.url).origin || resource.href !== configured) {
      throw new Error("invalid resource");
    }
  } catch {
    return Response.json({ error: "Invalid ChatGPT MCP URL" }, { status: 503, headers: cors });
  }

  const provider = new OAuthProvider<OAuthEnv>({
    apiRoute: MCP_PATH,
    apiHandler: {
      async fetch(req, bindings, execution) {
        if (new URL(req.url).pathname !== MCP_PATH) return new Response("Not found", { status: 404 });
        // The provider validates token expiry and audience, but application code
        // must enforce its own scopes (a refresh can narrow a grant).
        const auth = (execution as ExecutionContext & {
          auth?: { scope: string[]; userId?: string };
        }).auth;
        if (auth?.userId !== OWNER || !auth.scope.includes(OAUTH_SCOPE)) {
          return Response.json({ error: "Insufficient relay permission" }, {
            status: 403,
            headers: { ...cors, "WWW-Authenticate":
              `Bearer error="insufficient_scope", scope="${OAUTH_SCOPE}", resource_metadata="${resource.origin}/.well-known/oauth-protected-resource${MCP_PATH}"` },
          });
        }
        const stub = bindings.RELAY_HUB.get(bindings.RELAY_HUB.idFromName("default-relay-hub"));
        return handleMcpRequest(req, stub, cors, OAUTH_SCOPE);
      },
    },
    defaultHandler: { fetch: authorizeOwner },
    authorizeEndpoint: AUTHORIZE,
    tokenEndpoint: TOKEN,
    clientRegistrationEndpoint: REGISTER,
    scopesSupported: [OAUTH_SCOPE],
    requiredScopes: [OAUTH_SCOPE],
    resourceMetadata: {
      resource: configured,
      authorization_servers: [resource.origin],
      resource_name: "Context Relay",
    },
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: 3600,
    refreshTokenTTL: 7 * 24 * 3600,
  });
  // The library injects OAUTH_PROVIDER into its default handler.
  // Some clients probe the origin-level discovery URL before the path-specific
  // RFC 9728 URL. Both describe the same canonical protected resource.
  const path = new URL(request.url).pathname;
  const metadata = path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource" + MCP_PATH ||
    path === "/.well-known/oauth-authorization-server";
  let forwarded = request;
  if (metadata && (request.method === "GET" || request.method === "HEAD")) {
    const discovery = new URL(request.url);
    if (path === "/.well-known/oauth-protected-resource") {
      discovery.pathname += MCP_PATH;
    }
    forwarded = new Request(discovery, { method: "GET", headers: request.headers });
  }
  const response = await provider.fetch(forwarded, env as OAuthEnv, ctx);
  // Expose the public discovery documents and Bearer challenge to MCP clients.
  // Do not apply CORS to the interactive consent page or OAuth token exchange.
  if (metadata || path === MCP_PATH) {
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(cors)) headers.set(name, value);
    headers.set("Cache-Control", "no-store");
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status, statusText: response.statusText, headers,
    });
  }
  return response;
}

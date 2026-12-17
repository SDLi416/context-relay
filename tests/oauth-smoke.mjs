import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Miniflare } from "miniflare";

const origin = "https://relay.example";
const resource = origin + "/mcp/chatgpt";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const ownerSecret = randomBytes(32).toString("hex");
const mf = new Miniflare({ workers: [{
  name: "relay-test",
  modules: true,
  scriptPath: "dist/index.js",
  compatibilityDate: "2025-03-01",
  compatibilityFlags: ["global_fetch_strictly_public"],
  bindings: { CHATGPT_MCP_URL: resource, CHATGPT_OWNER_SECRET: ownerSecret, RELAY_TOKEN: randomBytes(32).toString("hex") },
  kvNamespaces: ["OAUTH_KV"],
  durableObjects: { RELAY_HUB: { className: "ContextRelayDO", useSQLite: true } },
}] });
try {
  const request = (path, options) => mf.dispatchFetch(origin + path, options);
  const metadata = await request("/.well-known/oauth-protected-resource/mcp/chatgpt");
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, resource);
  const reg = await request("/oauth/register", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: [callback], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], client_name: "Test client" }),
  });
  assert.ok(reg.ok, "DCR must succeed");
  const { client_id } = await reg.json();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({ client_id, redirect_uri: callback, response_type: "code", scope: "relay:access", state: "test-state", resource, code_challenge: challenge, code_challenge_method: "S256" });
  const path = "/oauth/authorize?" + query;
  const page = await request(path);
  assert.equal(page.status, 200);
  const csp = page.headers.get("Content-Security-Policy");
  assert.ok(csp.includes("form-action 'self' " + callback + ";"), "CSP must permit the validated OAuth callback");
  assert.ok(csp.includes("default-src 'none'"));
  const cookie = page.headers.get("Set-Cookie").split(";")[0];
  const csrf = (await page.text()).match(/name="csrf_token" value="([^"]+)"/)[1];
  const post = (headers, token = csrf) => request(path, {
    method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, ...headers },
    body: new URLSearchParams({ owner_secret: ownerSecret, csrf_token: token }).toString(),
  });
  assert.equal((await post({ Origin: "https://foreign.example" })).status, 403);
  assert.equal((await post({ Origin: "null" }, "invalid")).status, 403);
  const approval = await post({ Origin: "null" });
  assert.equal(approval.status, 303);
  const redirect = new URL(approval.headers.get("Location"));
  assert.equal(redirect.origin + redirect.pathname, callback);
  assert.equal(redirect.searchParams.get("state"), "test-state");
  const code = redirect.searchParams.get("code");
  assert.ok(code);
  const exchange = await request("/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id, code, redirect_uri: callback, code_verifier: verifier, resource }).toString(),
  });
  assert.equal(exchange.status, 200, "PKCE code exchange must succeed");
  const { access_token } = await exchange.json();
  assert.ok(access_token);
  const list = await request("/mcp/chatgpt", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + access_token },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(list.status, 200, "Authorized MCP tools/list must succeed");
  const json = await list.json();
  assert.ok(json.result.tools.some(t => t.name === "list_contexts"));
  console.log("OAuth regression: discovery, DCR, CSRF, callback CSP, PKCE exchange, and tools/list passed.");
} finally {
  await mf.dispose();
}

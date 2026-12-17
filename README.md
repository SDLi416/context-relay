# Context Relay

[中文说明](README.zh-CN.md)

An **ephemeral, self-hosted cross-agent context handoff hub** running on **Cloudflare Workers Free Tier** (SQLite Durable Objects).

Stop publishing public share links that get blocked by Cloudflare or login walls just to move context between **ChatGPT, Grok / Grok Bot, Gemini, Antigravity, Meta Muse, Claude**, and other AI agents.

Push your context to your private relay, pull it from another agent seconds later, and let it **auto-expire in minutes** (or **burn after reading**).

---

## Features

- **Remote MCP (Streamable HTTP)**: Works with both local agents (Antigravity, Claude Code, Cursor, desktop clients) and cloud-sandboxed agents (Grok Bot, Meta Muse).
- **Strong Consistency**: Powered by Cloudflare SQLite Durable Objects — push in one agent and pull milliseconds later from anywhere in the world (no KV propagation lag).
- **Ephemeral by Design**: Default 10-minute TTL with automatic Durable Object Alarm cleanup, plus optional `max_reads: 1` for strict **burn-after-reading**.
- **Built-in Quick-Drop Web UI + REST API**: Open `/` to manually paste/copy context from web-only chats, or connect a Chrome extension to `/api/drops`.
- **Dual Auth Support**: Works with `Authorization: Bearer <RELAY_TOKEN>` header **or** `/mcp/<RELAY_TOKEN>` URL path for clients that don't support custom headers.
- **Zero Cost on Free Tier**: Personal usage stays well under 1% of Cloudflare Workers Free Tier quotas.

---

## Option 1: One-Click Deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/SDLi416/context-relay)

After clicking **Deploy to Cloudflare**:
1. Go to your newly created Worker in the Cloudflare Dashboard.
2. Open **Settings → Variables and Secrets → Add**.
3. Add a **Secret** named `RELAY_TOKEN` with a long random string (e.g., generated via `openssl rand -hex 24`).
4. Save & deploy. Your Remote MCP endpoint is now live at:
   - `https://context-relay.<your-subdomain>.workers.dev/mcp`

---

## Option 2: Deploy with a Coding Agent (Copy-Paste Prompt)

Copy and paste the prompt below directly into **Antigravity, Claude Code, Codex, Cursor**, or any coding agent with terminal access to deploy your own private instance automatically:

```text
Please help me deploy this open-source project (`context-relay`, an ephemeral Remote MCP server on Cloudflare Workers) to my own Cloudflare account.

Repo URL: https://github.com/SDLi416/context-relay

Follow these steps carefully:
1. Clone the repository into a local folder (or use the current directory if already cloned) and inspect `wrangler.jsonc` and `package.json`.
2. Run `npm install` and verify TypeScript compiles cleanly with `npm run typecheck`.
3. Check if I am logged into Cloudflare with `npx wrangler whoami`. If not logged in, run `npx wrangler login` and wait for me to finish browser authentication.
4. Deploy the Worker to my Cloudflare account using `npx wrangler deploy`, and capture the deployed `https://*.workers.dev` URL.
5. Generate a cryptographically secure random 32-byte hex string for `RELAY_TOKEN` (do NOT commit or write this secret into any tracked file), and upload it via `npx wrangler secret put RELAY_TOKEN`.
6. Run an end-to-end smoke test against the live Worker:
   - Verify `GET /health` returns `{"ok":true,"configured":true}`.
   - Call `POST /mcp` with `tools/list` using `Authorization: Bearer <RELAY_TOKEN>`.
   - Push a quick test context via `push_context`, pull it back via `pull_context`, and burn it via `burn_context`.
7. Finally, present me with:
   - My live Quick-Drop Web UI URL (`https://<worker-url>/`)
   - My Remote MCP endpoint (`https://<worker-url>/mcp`) and URL-auth endpoint (`https://<worker-url>/mcp/<RELAY_TOKEN>`)
   - My `RELAY_TOKEN` (so I can save it in my password manager)
   - Ready-to-paste MCP configuration snippets for Antigravity, Grok Bot, and Meta Muse.
```

---

## Option 3: Manual CLI Deploy

```bash
git clone https://github.com/SDLi416/context-relay.git
cd context-relay
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put RELAY_TOKEN
```

---

## MCP Tools

| Tool | Description |
|---|---|
| `push_context` | Save a temporary context (`content`, optional `title`, `source`, `summary`, `ttl_seconds` default `600`, `max_reads` e.g. `1` for burn-after-reading). |
| `list_contexts` | List active (non-expired) drops with ID, source, title, summary, and remaining TTL. Does **not** consume reads. |
| `pull_context` | Fetch a drop by `id`, or omit `id` (defaults to `latest`) with optional `source` filter. Supports `mode: "full" | "summary"`. |
| `burn_context` | Immediately delete a drop by `id`, or pass `"all"` to wipe all active drops. |

---

## Connecting Your Agents

### Antigravity / MCP JSON Config

```json
{
  "mcpServers": {
    "context-relay": {
      "serverUrl": "https://context-relay.<your-subdomain>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_RELAY_TOKEN"
      }
    }
  }
}
```

### Grok Bot / Cloud Agents Supporting Custom Headers

- **Transport**: Streamable HTTP
- **URL**: `https://context-relay.<your-subdomain>.workers.dev/mcp`
- **Auth**: Bearer Token → `YOUR_RELAY_TOKEN`

### Agents Without Custom Header Support (URL Token Mode)

- **URL**: `https://context-relay.<your-subdomain>.workers.dev/mcp/YOUR_RELAY_TOKEN`

---

## Suggested Handoff Prompt for Any Agent

When you want to move a conversation from Agent A to Agent B:

- **In Agent A**: *"Summarize our current goal, confirmed decisions, key constraints, and open questions, then call `push_context` (source: `<agent-name>`) on context-relay."*
- **In Agent B**: *"Call `pull_context` on context-relay to load my latest handoff, then continue from where we left off."*

---

## License

MIT

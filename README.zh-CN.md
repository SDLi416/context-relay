# Context Relay（跨 Agent 临时上下文中转站）

[English](README.md)

一个部署在 **Cloudflare Workers 免费版**（基于 SQLite Durable Objects）上的开源、自托管、阅后即焚式 **Remote MCP 上下文中转站**。

告别为了在 **ChatGPT、Grok / Grok Bot、Gemini、Antigravity、Meta Muse** 等多个 Agent 之间共享上下文，被迫把聊天记录公开发布成链接却频频被拦截的痛点。把上下文推到你自己的私有中转站，几秒后在另一个 Agent 里直接拉取，几分钟后自动过期销毁。

---

## 核心特性

- **标准 Remote MCP（Streamable HTTP）**：一套接口同时打通本地客户端（Antigravity、桌面端、IDE）与纯云端 Agent（Grok Bot、Meta Muse）。
- **强一致性无延迟**：基于 SQLite Durable Objects，写入后毫秒级即可在全球任意节点读取，避免 Workers KV 跨区同步延迟。
- **默认短时过期 + 可选阅后即焚**：默认 10 分钟通过 Durable Object Alarm 自动清理；传 `max_reads: 1` 即可实现严格“读一次即销毁”。
- **自带极简网页面板 + REST API**：直接访问根路径 `/` 即可在网页端粘贴/复制上下文，也方便后续接 Chrome 插件无感同步。
- **双模式鉴权**：支持 `Authorization: Bearer <TOKEN>` Header，也支持 `/mcp/<TOKEN>` 路径鉴权，兼容不支持自定义 Header 的极简客户端。
- **免费额度极低消耗**：个人高频使用日消耗不到 Cloudflare Workers 免费额度的 1%。

---

## 方式一：一键部署到 Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/SDLi416/context-relay)

部署完成后，在 Cloudflare 控制台进入该 Worker 的 **Settings → Variables and Secrets**，添加一个名为 `RELAY_TOKEN` 的 **Secret**（填入一段高强度随机字符串）即可生效。

---

## 方式二：直接复制 Prompt 让 Coding Agent 帮你部署

把下面这段提示词直接发给 **Antigravity、Claude Code、Codex、Cursor** 等任意带终端能力的 Coding Agent，它会自动帮你完成拉取、登录、部署、配密钥和全链路验证：

```text
请帮我把开源项目 `context-relay`（一个运行在 Cloudflare Workers 免费版上的跨 Agent 临时 Remote MCP 中转站）部署到我自己的 Cloudflare 账号上。

仓库地址：https://github.com/SDLi416/context-relay

请按以下步骤执行：
1. 将仓库克隆到本地目录（如果当前目录已经是该项目则直接使用），检查 `wrangler.jsonc` 和 `package.json`。
2. 执行 `npm install` 并运行 `npm run typecheck` 确认类型检查通过。
3. 执行 `npx wrangler whoami` 检查 Cloudflare 登录状态；如果未登录，请运行 `npx wrangler login` 并等待我在浏览器完成授权。
4. 运行 `npx wrangler deploy` 部署 Worker，记录生成的 `https://*.workers.dev` 地址。
5. 生成一个 32 字节的加密随机十六进制字符串作为 `RELAY_TOKEN`（切勿写入或提交到任何 git 文件中），并通过 `npx wrangler secret put RELAY_TOKEN` 上传为生产环境 Secret。
6. 对线上地址执行一次端到端冒烟测试：
   - 请求 `GET /health` 确认返回 `{"ok":true,"configured":true}`；
   - 带上 `Authorization: Bearer <RELAY_TOKEN>` 调用 `POST /mcp` 的 `tools/list`；
   - 依次调用 `push_context`、`pull_context` 和 `burn_context` 完成写入、读取与销毁验证。
7. 最后整理输出给我：
   - Quick-Drop 网页端地址（`https://<worker-url>/`）
   - Remote MCP 地址（`https://<worker-url>/mcp`）以及免 Header 路径鉴权地址（`https://<worker-url>/mcp/<RELAY_TOKEN>`）
   - 生成的 `RELAY_TOKEN`（方便我存入密码管理器）
   - 可直接填入 Antigravity、Grok Bot、Meta Muse 的 MCP 配置片段。
```

---

## 方式三：手动命令行部署

```bash
git clone https://github.com/SDLi416/context-relay.git
cd context-relay
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put RELAY_TOKEN
```

---

## 暴露的 MCP 工具

- `push_context`：写入临时上下文（支持 `ttl_seconds` 默认 600 秒、可选 `max_reads: 1` 阅后即焚）
- `list_contexts`：查看当前未过期的上下文摘要列表（不消耗阅读次数）
- `pull_context`：按短 ID 或默认 `latest` 拉取全文（支持 `mode: "summary" | "full"`）
- `burn_context`：立即销毁指定 ID 或传入 `"all"` 一键清空

---

## 开源协议

MIT

## ChatGPT OAuth 接入（可选）

原有 `/mcp` Bearer Token 和 URL Token 接口保留。新增 `/mcp/chatgpt`，默认不启用。仅供单一所有者使用，授权后可读取、写入及删除所有中转上下文。

1. 安装依赖并运行 `npm run typecheck`。
2. 执行 `npx wrangler kv namespace create OAUTH_KV`，在 Wrangler 配置中添加 `kv_namespaces`，绑定名为 `OAUTH_KV` 的独立命名空间。
3. 设置 `CHATGPT_MCP_URL` 为实际 HTTPS 地址（以 `/mcp/chatgpt` 结尾），通过 `openssl rand -hex 32` 生成独立密钥并执行 `npx wrangler secret put CHATGPT_OWNER_SECRET`。可选设置 `CHATGPT_OAUTH_REDIRECT_URI` 为 ChatGPT 显示的精确回调地址。
4. 部署后检查 OAuth discovery 和 401 Bearer challenge。在具有自定义 MCP 权限的 ChatGPT 中以 OAuth 方式连接新地址，并在授权页面输入独立所有者密钥。

不要将密钥提交至仓库。建议对授权和注册入口配置限流。轮换所有者密钥不等于撤销已签发的 OAuth 授权；详细部署及安全说明见 [英文文档](README.md#chatgpt-oauth-optional)。账号权限限制仍然独立存在。

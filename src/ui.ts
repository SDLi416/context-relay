export const QUICK_DROP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Context Relay — Ephemeral Cross-Agent Handoff</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #090b10;
      --panel: #111520;
      --border: #1f2638;
      --text: #e6ebf5;
      --muted: #8a95ad;
      --accent: #6366f1;
      --accent-hover: #7c7ff6;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at top, #13192b 0%, var(--bg) 55%);
      color: var(--text);
      min-height: 100vh;
      padding: 32px 16px;
    }
    .wrap { max-width: 760px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 24px; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
    .sub { color: var(--muted); font-size: 13px; }
    .card {
      background: rgba(17, 21, 32, 0.85);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px;
      margin-bottom: 18px;
      backdrop-filter: blur(8px);
    }
    label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    input, select, textarea {
      width: 100%;
      background: #0c1018;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      padding: 10px 12px;
      font-size: 14px;
      font-family: inherit;
    }
    textarea { min-height: 150px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 12px; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
    button {
      background: var(--accent);
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 9px 16px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    button:hover { background: var(--accent-hover); }
    button.ghost { background: transparent; border: 1px solid var(--border); color: var(--text); }
    button.danger { background: rgba(239, 68, 68, 0.14); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.35); }
    .drop {
      border-top: 1px solid var(--border);
      padding: 14px 0;
    }
    .drop:first-child { border-top: 0; padding-top: 4px; }
    .drop-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .badge {
      display: inline-block;
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      background: #1a2133;
      color: #a5b4fc;
      font-family: ui-monospace, monospace;
    }
    .meta { font-size: 12px; color: var(--muted); margin: 6px 0; }
    .status { font-size: 13px; color: #86efac; }
    .error { font-size: 13px; color: #fca5a5; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Context Relay</h1>
        <div class="sub">Ephemeral cross-agent clipboard &amp; Remote MCP hub</div>
      </div>
      <div class="sub">MCP Endpoint: <code>/mcp</code></div>
    </header>

    <div class="card">
      <label for="token">Relay Token (saved locally in your browser only)</label>
      <div class="row" style="margin-top:0">
        <input id="token" type="password" placeholder="Paste your RELAY_TOKEN..." style="flex:1" />
        <button class="ghost" id="saveTokenBtn">Save &amp; Refresh</button>
      </div>
    </div>

    <div class="card">
      <div class="grid">
        <div>
          <label for="source">Source Agent</label>
          <select id="source">
            <option value="chatgpt">ChatGPT</option>
            <option value="grok">Grok</option>
            <option value="gemini">Gemini</option>
            <option value="antigravity">Antigravity</option>
            <option value="muse">Meta Muse</option>
            <option value="web">Web / Manual</option>
          </select>
        </div>
        <div>
          <label for="ttl">Expires In</label>
          <select id="ttl">
            <option value="300">5 minutes</option>
            <option value="600" selected>10 minutes</option>
            <option value="1800">30 minutes</option>
            <option value="3600">60 minutes</option>
          </select>
        </div>
        <div>
          <label for="maxReads">Read Limit</label>
          <select id="maxReads">
            <option value="">Unlimited (TTL only)</option>
            <option value="1">1 read (Burn after reading)</option>
            <option value="3">3 reads</option>
          </select>
        </div>
      </div>
      <div style="margin-bottom:12px">
        <label for="title">Title (optional)</label>
        <input id="title" type="text" placeholder="e.g. Architecture discussion from Grok" />
      </div>
      <div>
        <label for="content">Context / Conversation Markdown</label>
        <textarea id="content" placeholder="Paste chat history or handoff notes here..."></textarea>
      </div>
      <div class="row">
        <button id="pushBtn">Push to Relay</button>
        <span id="msg"></span>
      </div>
    </div>

    <div class="card">
      <div class="drop-head" style="margin-bottom:10px">
        <strong>Active Drops</strong>
        <div class="row" style="margin-top:0">
          <button class="ghost" id="refreshBtn">Refresh</button>
          <button class="danger" id="burnAllBtn">Burn All</button>
        </div>
      </div>
      <div id="list" class="sub">Enter your token to view active drops.</div>
    </div>
  </div>

  <script>
    const tokenInput = document.getElementById("token");
    const listEl = document.getElementById("list");
    tokenInput.value = localStorage.getItem("context_relay_token") || "";

    function getHeaders() {
      const token = localStorage.getItem("context_relay_token") || "";
      return {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      };
    }

    function setMsg(text, isErr = false) {
      const el = document.getElementById("msg");
      el.className = isErr ? "error" : "status";
      el.textContent = text;
    }

    function saveToken() {
      localStorage.setItem("context_relay_token", tokenInput.value.trim());
      loadDrops();
    }

    async function pushDrop() {
      const content = document.getElementById("content").value.trim();
      if (!content) return setMsg("Please paste some content first.", true);
      const maxReadsVal = document.getElementById("maxReads").value;
      const body = {
        source: document.getElementById("source").value,
        title: document.getElementById("title").value.trim() || undefined,
        ttl_seconds: Number(document.getElementById("ttl").value),
        max_reads: maxReadsVal ? Number(maxReadsVal) : undefined,
        content
      };
      const res = await fetch("/api/drops", { method: "POST", headers: getHeaders(), body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) return setMsg(data.error || "Failed to push drop", true);
      document.getElementById("content").value = "";
      document.getElementById("title").value = "";
      setMsg("Pushed drop [" + data.id + "] — expires in " + data.expires_in_seconds + "s");
      loadDrops();
    }

    async function loadDrops() {
      const token = localStorage.getItem("context_relay_token") || "";
      if (!token) {
        listEl.textContent = "Enter your token to view active drops.";
        return;
      }
      const res = await fetch("/api/drops", { headers: getHeaders() });
      const data = await res.json();
      if (!res.ok) {
        listEl.innerHTML = '<span class="error">' + escapeHtml(data.error || "Unauthorized") + '</span>';
        return;
      }
      if (!data.drops.length) {
        listEl.textContent = "No active drops right now.";
        return;
      }
      listEl.innerHTML = data.drops.map(d => {
        const reads = d.max_reads ? (d.remaining_reads + "/" + d.max_reads + " reads left") : (d.read_count + " reads");
        const safeId = escapeHtml(d.id);
        return '<div class="drop">' +
          '<div class="drop-head">' +
            '<div><span class="badge">' + safeId + '</span> <span class="badge">' + escapeHtml(d.source) + '</span> <strong>' + escapeHtml(d.title) + '</strong></div>' +
            '<div class="row" style="margin-top:0">' +
              '<button class="ghost" data-action="copy" data-id="' + safeId + '">Copy</button>' +
              '<button class="danger" data-action="burn" data-id="' + safeId + '">Burn</button>' +
            '</div>' +
          '</div>' +
          '<div class="meta">Expires in ' + d.expires_in_seconds + 's &middot; ' + reads + ' &middot; ' + d.content_length + ' chars</div>' +
          '<div class="sub">' + escapeHtml(d.summary) + '</div>' +
        '</div>';
      }).join("");
    }

    async function copyDrop(id) {
      const res = await fetch("/api/drops/" + encodeURIComponent(id), { headers: getHeaders() });
      const data = await res.json();
      if (!res.ok) return setMsg(data.error || "Failed to read drop", true);
      await navigator.clipboard.writeText(data.content);
      setMsg("Copied [" + id + "] to clipboard" + (data.burned ? " (burned)" : ""));
      loadDrops();
    }

    async function burnDrop(id) {
      await fetch("/api/drops/" + encodeURIComponent(id), { method: "DELETE", headers: getHeaders() });
      loadDrops();
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }

    document.getElementById("saveTokenBtn").addEventListener("click", saveToken);
    document.getElementById("pushBtn").addEventListener("click", pushDrop);
    document.getElementById("refreshBtn").addEventListener("click", loadDrops);
    document.getElementById("burnAllBtn").addEventListener("click", () => burnDrop("all"));
    listEl.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (action === "copy") copyDrop(id);
      if (action === "burn") burnDrop(id);
    });

    if (tokenInput.value) loadDrops();
  </script>
</body>
</html>
`;

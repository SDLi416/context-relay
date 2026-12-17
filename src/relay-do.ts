import { DurableObject } from "cloudflare:workers";
import type { CreateDropInput, DropFull, DropSummary, Env } from "./types";

interface DropRow {
  id: string;
  source: string;
  title: string;
  summary: string;
  content: string;
  tags: string;
  created_at: number;
  expires_at: number;
  max_reads: number | null;
  read_count: number;
}

const ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

function generateShortId(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  }
  return out;
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function toSummary(row: DropRow, now: number): DropSummary {
  const remainingReads =
    row.max_reads === null ? null : Math.max(0, row.max_reads - row.read_count);
  return {
    id: row.id,
    source: row.source,
    title: row.title,
    summary: row.summary,
    tags: parseTags(row.tags),
    created_at: row.created_at,
    expires_at: row.expires_at,
    expires_in_seconds: Math.max(0, Math.ceil((row.expires_at - now) / 1000)),
    read_count: row.read_count,
    max_reads: row.max_reads,
    remaining_reads: remainingReads,
    content_length: row.content.length,
  };
}

export class ContextRelayDO extends DurableObject<Env> {
  private initialized = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private ensureSchema(): void {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS drops (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        max_reads INTEGER,
        read_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_drops_expires_at ON drops (expires_at);
      CREATE INDEX IF NOT EXISTS idx_drops_created_at ON drops (created_at DESC);
    `);
    this.initialized = true;
  }

  private purgeExpired(now: number): number {
    this.ensureSchema();
    const cursor = this.ctx.storage.sql.exec(
      "DELETE FROM drops WHERE expires_at <= ?",
      now
    );
    return cursor.rowsWritten;
  }

  private async scheduleNextAlarm(): Promise<void> {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec("SELECT MIN(expires_at) AS next_expiry FROM drops")
      .toArray();
    const nextExpiry = rows[0]?.next_expiry;
    if (typeof nextExpiry === "number" && Number.isFinite(nextExpiry)) {
      await this.ctx.storage.setAlarm(nextExpiry);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async alarm(): Promise<void> {
    this.purgeExpired(Date.now());
    await this.scheduleNextAlarm();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "POST" && path === "/drops") {
        const body = (await request.json()) as CreateDropInput;
        const result = await this.createDrop(body);
        return Response.json(result, { status: 201 });
      }

      if (request.method === "GET" && path === "/drops") {
        const source = url.searchParams.get("source") || undefined;
        const limit = Number(url.searchParams.get("limit") || "20");
        const items = this.listDrops(source, limit);
        return Response.json({ drops: items, count: items.length });
      }

      if (request.method === "GET" && path.startsWith("/drops/")) {
        const id = decodeURIComponent(path.slice("/drops/".length));
        const mode = url.searchParams.get("mode") === "summary" ? "summary" : "full";
        const source = url.searchParams.get("source") || undefined;
        const drop = await this.pullDrop(id, mode, source);
        if (!drop) {
          return Response.json(
            { error: "Context drop not found or already expired/burned." },
            { status: 404 }
          );
        }
        return Response.json(drop);
      }

      if (request.method === "DELETE" && path.startsWith("/drops/")) {
        const id = decodeURIComponent(path.slice("/drops/".length));
        const deleted = await this.burnDrop(id);
        return Response.json({ deleted, id });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal DO error";
      return Response.json({ error: message }, { status: 400 });
    }
  }

  private async createDrop(input: CreateDropInput): Promise<DropSummary> {
    this.ensureSchema();
    const now = Date.now();
    this.purgeExpired(now);

    const content = typeof input.content === "string" ? input.content.trim() : "";
    if (!content) {
      throw new Error("`content` must be a non-empty string.");
    }

    const maxBytes = Number(this.env.MAX_PAYLOAD_BYTES || "524288");
    const contentBytes = new TextEncoder().encode(content).byteLength;
    if (contentBytes > maxBytes) {
      throw new Error(`Payload exceeds MAX_PAYLOAD_BYTES (${maxBytes} bytes).`);
    }

    const defaultTtl = Number(this.env.DEFAULT_TTL_SECONDS || "600");
    const maxTtl = Number(this.env.MAX_TTL_SECONDS || "3600");
    const requestedTtl =
      typeof input.ttl_seconds === "number" && Number.isFinite(input.ttl_seconds)
        ? Math.floor(input.ttl_seconds)
        : defaultTtl;
    const ttlSeconds = Math.max(30, Math.min(maxTtl, requestedTtl));

    let maxReads: number | null = null;
    if (typeof input.max_reads === "number" && Number.isFinite(input.max_reads)) {
      const n = Math.floor(input.max_reads);
      if (n >= 1) maxReads = n;
    }

    const source = (input.source || "unknown").trim().slice(0, 64) || "unknown";
    const firstLine = content.split(/\r?\n/).find((l) => l.trim().length > 0) || "Untitled Context";
    const title = (input.title || firstLine.replace(/^#+\s*/, "")).trim().slice(0, 120);
    const summary = (
      input.summary ||
      (content.length > 240 ? content.slice(0, 240).trimEnd() + "..." : content)
    )
      .trim()
      .slice(0, 600);
    const tags = Array.isArray(input.tags)
      ? input.tags
          .map((t) => String(t).trim())
          .filter(Boolean)
          .slice(0, 10)
      : [];

    const id = generateShortId(6);
    const expiresAt = now + ttlSeconds * 1000;

    this.ctx.storage.sql.exec(
      `INSERT INTO drops (id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      id,
      source,
      title,
      summary,
      content,
      JSON.stringify(tags),
      now,
      expiresAt,
      maxReads
    );

    await this.scheduleNextAlarm();

    return {
      id,
      source,
      title,
      summary,
      tags,
      created_at: now,
      expires_at: expiresAt,
      expires_in_seconds: ttlSeconds,
      read_count: 0,
      max_reads: maxReads,
      remaining_reads: maxReads,
      content_length: content.length,
    };
  }

  private listDrops(source?: string, limit = 20): DropSummary[] {
    this.ensureSchema();
    const now = Date.now();
    this.purgeExpired(now);

    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit || 20)));
    const rows = source
      ? (this.ctx.storage.sql
          .exec(
            `SELECT id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count
             FROM drops
             WHERE LOWER(source) = LOWER(?)
             ORDER BY created_at DESC
             LIMIT ?`,
            source,
            safeLimit
          )
          .toArray() as unknown as DropRow[])
      : (this.ctx.storage.sql
          .exec(
            `SELECT id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count
             FROM drops
             ORDER BY created_at DESC
             LIMIT ?`,
            safeLimit
          )
          .toArray() as unknown as DropRow[]);

    return rows.map((row) => toSummary(row, now));
  }

  private async pullDrop(
    id: string,
    mode: "summary" | "full",
    source?: string
  ): Promise<DropFull | DropSummary | null> {
    this.ensureSchema();
    const now = Date.now();
    this.purgeExpired(now);

    let rows: DropRow[];
    if (id === "latest") {
      rows = source
        ? (this.ctx.storage.sql
            .exec(
              `SELECT id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count
               FROM drops
               WHERE LOWER(source) = LOWER(?)
               ORDER BY created_at DESC
               LIMIT 1`,
              source
            )
            .toArray() as unknown as DropRow[])
        : (this.ctx.storage.sql
            .exec(
              `SELECT id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count
               FROM drops
               ORDER BY created_at DESC
               LIMIT 1`
            )
            .toArray() as unknown as DropRow[]);
    } else {
      rows = this.ctx.storage.sql
        .exec(
          `SELECT id, source, title, summary, content, tags, created_at, expires_at, max_reads, read_count
           FROM drops
           WHERE id = ?
           LIMIT 1`,
          id
        )
        .toArray() as unknown as DropRow[];
    }

    const row = rows[0];
    if (!row) return null;

    if (mode === "summary") {
      return toSummary(row, now);
    }

    const newReadCount = row.read_count + 1;
    let burned = false;

    if (row.max_reads !== null && newReadCount >= row.max_reads) {
      this.ctx.storage.sql.exec("DELETE FROM drops WHERE id = ?", row.id);
      burned = true;
      await this.scheduleNextAlarm();
    } else {
      this.ctx.storage.sql.exec(
        "UPDATE drops SET read_count = ? WHERE id = ?",
        newReadCount,
        row.id
      );
    }

    const updatedRow: DropRow = { ...row, read_count: newReadCount };
    return {
      ...toSummary(updatedRow, now),
      content: row.content,
      burned,
    };
  }

  private async burnDrop(id: string): Promise<number> {
    this.ensureSchema();
    const now = Date.now();
    this.purgeExpired(now);

    const cursor =
      id === "all"
        ? this.ctx.storage.sql.exec("DELETE FROM drops")
        : this.ctx.storage.sql.exec("DELETE FROM drops WHERE id = ?", id);

    await this.scheduleNextAlarm();
    return cursor.rowsWritten;
  }
}

export interface Env {
  RELAY_HUB: DurableObjectNamespace;
  RELAY_TOKEN?: string;
  OAUTH_KV?: KVNamespace;
  CHATGPT_MCP_URL?: string;
  CHATGPT_OWNER_SECRET?: string;
  CHATGPT_OAUTH_REDIRECT_URI?: string;
  DEFAULT_TTL_SECONDS?: string;
  MAX_TTL_SECONDS?: string;
  MAX_PAYLOAD_BYTES?: string;
}

export interface CreateDropInput {
  content: string;
  title?: string;
  source?: string;
  summary?: string;
  tags?: string[];
  ttl_seconds?: number;
  max_reads?: number | null;
}

export interface DropSummary {
  id: string;
  source: string;
  title: string;
  summary: string;
  tags: string[];
  created_at: number;
  expires_at: number;
  expires_in_seconds: number;
  read_count: number;
  max_reads: number | null;
  remaining_reads: number | null;
  content_length: number;
}

export interface DropFull extends DropSummary {
  content: string;
  burned: boolean;
}

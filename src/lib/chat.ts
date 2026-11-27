/**
 * Chat transport.
 *
 * Two channels exist on the backend and they are not interchangeable:
 *
 *  1. `/api/ws` — the real-time socket. Send `{target, kind, content}`; receive
 *     persisted messages as `{id, kind, source_id, target_id, timestamp,
 *     content}`. `target` is omitted entirely for broadcast.
 *  2. `POST /api/channels/chat` — request/response for agent channels. This is
 *     **not** a streaming endpoint. The previous UI posted to
 *     `/api/channels/chat/stream`, which does not exist on the backend (it
 *     answered 404), and it also parsed the response as server-sent events even
 *     though the handler replies with a single JSON body.
 *
 * This module wraps both, plus history paging.
 */

import type { RawChatHistory, RawChatMessage } from "../types/api";
import type { ChatMessage } from "../types/model";
import { normalizeChatMessage } from "./normalize";
import { getApiBase } from "./api";

export interface ChatSocketHandlers {
  onMessage: (message: ChatMessage, selfId: string) => void;
  onOpen: () => void;
  onClose: () => void;
  onLatency: (ms: number) => void;
}

/**
 * A reconnecting WebSocket client with an application-level heartbeat.
 *
 * The backend answers `{"kind":"ping"}` with `{"kind":"pong"}`; a missing pong
 * for two intervals means the link is dead even if `readyState` still says OPEN
 * (common behind proxies that drop idle connections silently).
 */
export class ChatSocket {
  private socket: WebSocket | null = null;
  private heartbeat: number | null = null;
  private reconnect: number | null = null;
  private lastPongAt = 0;
  private closedByUser = false;
  private reconnectAttempts = 0;
  private selfId = "";
  private handlers: ChatSocketHandlers;

  constructor(handlers: ChatSocketHandlers) {
    this.handlers = handlers;
  }

  get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  setSelfId(id: string): void {
    this.selfId = id;
  }

  connect(): void {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;

    this.closedByUser = false;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const base = getApiBase().replace(/\/?$/, "");
    const url = `${protocol}//${window.location.host}${base}/ws`;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.lastPongAt = Date.now();
      this.startHeartbeat();
      this.handlers.onOpen();
    };

    socket.onclose = () => {
      this.stopHeartbeat();
      this.handlers.onClose();
      if (!this.closedByUser) this.scheduleReconnect();
    };

    socket.onerror = () => {
      // `onclose` always follows; closing here keeps the state machine simple.
      socket.close();
    };

    socket.onmessage = (event) => {
      this.handleFrame(event.data);
    };
  }

  private handleFrame(data: unknown): void {
    if (typeof data !== "string") return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;

    const frame = parsed as RawChatMessage;

    if (frame.kind === "pong") {
      this.lastPongAt = Date.now();
      this.handlers.onLatency(this.lastPongAt - (this.lastPingSentAt ?? this.lastPongAt));
      return;
    }
    // Control frames never carry chat content.
    if (frame.kind === "ping" || frame.kind === "sync") return;

    const message = normalizeChatMessage(frame, this.selfId);
    if (message) this.handlers.onMessage(message, this.selfId);
  }

  private lastPingSentAt: number | null = null;

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = window.setInterval(() => {
      if (!this.isOpen) return;

      // Two missed pongs: assume the link is dead and force a reconnect.
      if (Date.now() - this.lastPongAt > 15_000) {
        this.socket?.close();
        return;
      }

      this.lastPingSentAt = Date.now();
      this.socket?.send(JSON.stringify({ kind: "ping" }));
    }, 5_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnect !== null) return;
    // Capped exponential backoff: 1s, 2s, 4s, 8s, then every 10s.
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 10_000);
    this.reconnectAttempts += 1;
    this.reconnect = window.setTimeout(() => {
      this.reconnect = null;
      this.connect();
    }, delay);
  }

  /**
   * Send a chat message. `target` is omitted for broadcast, matching the
   * backend's `if t == "broadcast" { None }` handling.
   */
  send(target: string, kind: string, content: unknown): boolean {
    if (!this.isOpen) return false;
    const payload: Record<string, unknown> = { kind, content };
    if (target && target !== "broadcast") payload.target = target;
    this.socket?.send(JSON.stringify(payload));
    return true;
  }

  close(): void {
    this.closedByUser = true;
    this.stopHeartbeat();
    if (this.reconnect !== null) {
      window.clearTimeout(this.reconnect);
      this.reconnect = null;
    }
    this.socket?.close();
    this.socket = null;
  }
}

/* ----------------------------------------------------------------- history --- */

export interface HistoryPage {
  messages: ChatMessage[];
  hasMore: boolean;
  nextBefore: number | null;
}

/**
 * Fetch a page of persisted history for a conversation.
 *
 * `peer` is the conversation key the backend stores messages under:
 * `broadcast` for the global channel, a peer id for a DM, or
 * `channel::<peer>::<channel>` for an agent channel.
 */
export async function fetchHistory(
  peerKey: string,
  selfId: string,
  options: { limit?: number; before?: number | null; signal?: AbortSignal } = {},
): Promise<HistoryPage> {
  const { limit = 30, before = null, signal } = options;

  const params = new URLSearchParams({
    peer: peerKey,
    limit: String(limit),
  });
  if (before !== null && before >= 0) params.set("before", String(before));

  const response = await fetch(`${getApiBase()}/chat/messages?${params.toString()}`, {
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    throw new Error(`History request failed: HTTP ${response.status}`);
  }

  const payload = (await response.json()) as RawChatHistory;
  const items = Array.isArray(payload.items) ? payload.items : [];

  const messages = items
    .map((item) => normalizeChatMessage(item, selfId))
    .filter((m): m is ChatMessage => m !== null);

  // `next_before` is -1 when the backend has no older page.
  const nextBefore =
    typeof payload.next_before === "number" && payload.next_before >= 0
      ? payload.next_before
      : null;

  return {
    messages,
    hasMore: Boolean(payload.has_more),
    nextBefore,
  };
}

/* --------------------------------------------------------- channel request --- */

export interface ChannelRequest {
  peerId: string;
  channelId: string;
  channelType: string;
  prompt: string;
  sessionKey: string;
}

export interface ChannelReply {
  content: string;
  /** Present when the backend reported an error envelope. */
  error: string | null;
}

/**
 * Send one turn to an agent channel.
 *
 * The response is a single JSON document shaped
 * `{ message: { content: string } }` on success, or `{ error, ... }` on
 * failure. The prompt and reply are persisted server-side, so the caller
 * reloads history afterwards rather than appending locally.
 */
export async function sendChannelTurn(req: ChannelRequest): Promise<ChannelReply> {
  const response = await fetch(`${getApiBase()}/channels/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      peer_id: req.peerId,
      channel_id: req.channelId,
      channel_type: req.channelType,
      messages: [{ role: "user", content: req.prompt }],
      session_key: req.sessionKey,
      // The backend accepts `stream` but the HTTP handler is not an SSE
      // endpoint, so asking for a stream would only produce a JSON body.
      stream: false,
    }),
  });

  const text = await response.text();

  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === "object" ? (v as Record<string, unknown>) : null;

  const body = asRecord(parsed);

  if (!response.ok) {
    const errField = body?.error;
    const msgField = body?.message;
    const detail =
      typeof msgField === "string"
        ? msgField
        : typeof errField === "string"
          ? errField
          : text.slice(0, 200) || `HTTP ${response.status}`;
    return { content: "", error: detail };
  }

  const message = asRecord(body?.message);
  const content = message?.content;
  if (typeof content === "string") {
    return { content, error: null };
  }

  // A 2xx without a message body still means the turn was accepted.
  return { content: "", error: null };
}

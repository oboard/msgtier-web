/**
 * Chat session state, shared between the conversation list and the thread view.
 *
 * The two are separate routes (so the back button works), but they must share
 * one WebSocket and one message buffer — otherwise navigating between them would
 * open a second socket and re-fetch history.
 *
 * Conversations are keyed exactly as the backend stores them:
 *   - `broadcast`                       global chat
 *   - `<peerId>`                        direct message
 *   - `channel::<peerId>::<channelId>`  agent channel
 */

import { computed, ref, shallowRef } from "vue";
import type { ChatMessage } from "../types/model";
import { ChatSocket, fetchHistory, sendChannelTurn } from "../lib/chat";
import { channelKey, isChannelKey, parseChannelKey } from "../lib/conversation";
import { uploadObject } from "../lib/api";
import { remotePeers, selfPeer, statusRef } from "../stores/status";

export const BROADCAST = "broadcast";

export interface Conversation {
  key: string;
  kind: "broadcast" | "peer" | "channel";
  label: string;
  subtitle: string;
  peerId: string | null;
  channelId: string | null;
  channelType: string | null;
  state: string | null;
  /** Only channels use request/response; everything else uses the socket. */
  isChannel: boolean;
}

/** All reachable conversations, derived from the live node state. */
export const conversations = computed<Conversation[]>(() => {
  const list: Conversation[] = [
    {
      key: BROADCAST,
      kind: "broadcast",
      label: "Global chat",
      subtitle: "every connected peer",
      peerId: null,
      channelId: null,
      channelType: null,
      state: null,
      isChannel: false,
    },
  ];

  for (const peer of remotePeers.value) {
    if (peer.connections.length === 0) continue;
    list.push({
      key: peer.id,
      kind: "peer",
      label: peer.shortId,
      subtitle: `${peer.connections.length} link${peer.connections.length === 1 ? "" : "s"}`,
      peerId: peer.id,
      channelId: null,
      channelType: null,
      state: null,
      isChannel: false,
    });
  }

  // Channels are advertised by every peer, including the local node.
  const me = statusRef.value?.peerId ?? "";
  for (const peer of statusRef.value?.peers ?? []) {
    for (const channel of peer.channels) {
      list.push({
        key: channelKey(peer.id, channel.id),
        kind: "channel",
        label: channel.label,
        subtitle: `${peer.id === me ? "this node" : peer.shortId} · ${channel.type}`,
        peerId: peer.id,
        channelId: channel.id,
        channelType: channel.type,
        state: channel.state,
        isChannel: true,
      });
    }
  }

  return list;
});

/** Look up a conversation by key, synthesising one for an unknown target. */
export function findConversation(key: string): Conversation | null {
  const known = conversations.value.find((c) => c.key === key);
  if (known) return known;

  if (isChannelKey(key)) {
    const parsed = parseChannelKey(key);
    if (!parsed) return null;
    return {
      key,
      kind: "channel",
      label: parsed.channelId,
      subtitle: parsed.peerId,
      peerId: parsed.peerId,
      channelId: parsed.channelId,
      channelType: null,
      state: null,
      isChannel: true,
    };
  }

  // A peer that has since disconnected still deserves a readable thread.
  return {
    key,
    kind: "peer",
    label: key,
    subtitle: "direct message",
    peerId: key,
    channelId: null,
    channelType: null,
    state: null,
    isChannel: false,
  };
}

/* ------------------------------------------------------------------ messages --- */

export const messages = shallowRef<ChatMessage[]>([]);
export const historyLoading = ref(false);
export const historyHasMore = ref(true);
export const historyCursor = ref<number | null>(null);
export const socketConnected = ref(false);
export const socketLatency = ref<number | null>(null);
export const chatError = ref<string | null>(null);
export const sending = ref(false);

export const selfId = computed(() => selfPeer.value?.id ?? statusRef.value?.peerId ?? "");

let socket: ChatSocket | null = null;
let started = false;

function upsert(message: ChatMessage): void {
  const existing = messages.value.findIndex((m) => m.id === message.id);
  if (existing >= 0) {
    const next = messages.value.slice();
    next[existing] = message;
    messages.value = next;
  } else {
    messages.value = [...messages.value, message];
  }
}

function remove(id: string): void {
  messages.value = messages.value.filter((m) => m.id !== id);
}

/** Start the socket once for the whole session. */
export function startChat(): void {
  if (started) return;
  started = true;

  socket = new ChatSocket({
    onOpen: () => {
      socketConnected.value = true;
    },
    onClose: () => {
      socketConnected.value = false;
    },
    onLatency: (ms) => {
      socketLatency.value = ms;
    },
    onMessage: (message) => upsert(message),
  });
  socket.setSelfId(selfId.value);
  socket.connect();
}

export function stopChat(): void {
  socket?.close();
  socket = null;
  started = false;
  socketConnected.value = false;
}

/** Keep `isSelf` correct once the first status poll identifies this node. */
export function syncSelfId(): void {
  socket?.setSelfId(selfId.value);
}

/* ------------------------------------------------------------------- history --- */

export async function loadHistory(target: string, reset: boolean): Promise<void> {
  if (historyLoading.value) return;
  if (!reset && !historyHasMore.value) return;

  historyLoading.value = true;
  chatError.value = null;

  try {
    const page = await fetchHistory(target, selfId.value, {
      limit: 30,
      before: reset ? null : historyCursor.value,
    });

    if (reset) {
      messages.value = page.messages;
      historyHasMore.value = page.hasMore;
      historyCursor.value = page.nextBefore;
    } else {
      // The socket may already have delivered a message that is also in this
      // older page; de-duplicate so the thread does not show it twice.
      const known = new Set(messages.value.map((m) => m.id));
      const older = page.messages.filter((m) => !known.has(m.id));
      messages.value = [...older, ...messages.value];
      historyHasMore.value = page.hasMore;
      historyCursor.value = page.nextBefore;
    }
  } catch (error) {
    chatError.value = error instanceof Error ? error.message : "History unavailable";
  } finally {
    historyLoading.value = false;
  }
}

/** Messages belonging to one conversation, oldest first. */
export function messagesFor(target: string): ChatMessage[] {
  return messages.value
    .filter((m) => {
      if (target === BROADCAST) return m.targetId === BROADCAST || m.targetId === "";
      return m.targetId === target || m.sourceId === target;
    })
    .sort((a, b) => a.timestamp - b.timestamp);
}

/* --------------------------------------------------------------------- send --- */

/** Send a plain text message over the socket. */
export function sendText(target: string, text: string): void {
  const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  upsert({
    id: optimisticId,
    sourceId: selfId.value || "self",
    targetId: target,
    kind: "text",
    text,
    attachment: null,
    timestamp: Date.now(),
    isSelf: true,
    pending: true,
  });

  const ok = socket?.send(target, "text", text) ?? false;
  if (!ok) {
    const found = messages.value.find((m) => m.id === optimisticId);
    if (found) upsert({ ...found, pending: false, failed: true });
    chatError.value = "Not connected — message not sent";
  }
}

/** Upload a file and send it as an attachment message. */
export async function sendAttachment(target: string, file: File): Promise<void> {
  const objectId = await uploadObject(file);
  const kind = file.type.startsWith("image/")
    ? "image"
    : file.type.startsWith("video/")
      ? "video"
      : "file";

  const ok = socket?.send(target, kind, {
    id: objectId,
    filename: file.name || "file",
    type: file.type || "application/octet-stream",
    size: file.size,
  });

  if (!ok) throw new Error("Upload finished but the socket was closed before sending");
}

/** Share a path that already exists on the server, without uploading bytes. */
export async function sendServerPath(target: string, path: string): Promise<void> {
  const response = await fetch("/api/object/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const result = (await response.json()) as { id?: string };
  if (!result.id) throw new Error("no object id returned");

  socket?.send(target, "file", {
    id: result.id,
    filename: path.split(/[/\\]/).pop() || "file",
    type: "application/octet-stream",
    size: 0,
  });
}

/**
 * Send one turn to an agent channel.
 *
 * The reply is persisted server-side, so history is reloaded afterwards rather
 * than appended locally.
 */
export async function sendChannel(target: string, text: string): Promise<void> {
  const conv = findConversation(target);
  const parsed = parseChannelKey(target);
  const peerId = conv?.peerId ?? parsed?.peerId ?? "";
  const channelId = conv?.channelId ?? parsed?.channelId ?? "";
  const channelType = conv?.channelType ?? "";

  if (!peerId || !channelId) {
    chatError.value = "Channel target is malformed";
    return;
  }

  sending.value = true;
  chatError.value = null;

  const pendingId = `local-${Date.now()}`;
  upsert({
    id: pendingId,
    sourceId: selfId.value || "self",
    targetId: target,
    kind: "text",
    text,
    attachment: null,
    timestamp: Date.now(),
    isSelf: true,
    pending: true,
  });

  try {
    const reply = await sendChannelTurn({
      peerId,
      channelId,
      channelType,
      prompt: text,
      sessionKey: `chat:${selfId.value}:${peerId}:${channelId}`,
    });

    if (reply.error) chatError.value = reply.error;
    await loadHistory(target, true);
  } catch (error) {
    chatError.value = error instanceof Error ? error.message : "Channel request failed";
  } finally {
    remove(pendingId);
    sending.value = false;
  }
}

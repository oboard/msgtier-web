/**
 * Conversation key helpers.
 *
 * Keys must match the backend's storage convention exactly, because history is
 * looked up by this string. The backend builds channel keys as
 * `channel_target_id(peer_id, channel_id) => "channel::" + peer_id + "::" + channel_id`.
 */

const CHANNEL_SEPARATOR = "::";
const CHANNEL_PREFIX = "channel";

export function channelKey(peerId: string, channelId: string): string {
  return `${CHANNEL_PREFIX}${CHANNEL_SEPARATOR}${peerId}${CHANNEL_SEPARATOR}${channelId}`;
}

export function isChannelKey(key: string): boolean {
  return key.startsWith(`${CHANNEL_PREFIX}${CHANNEL_SEPARATOR}`);
}

export interface ParsedChannelKey {
  peerId: string;
  channelId: string;
}

/**
 * Parse `channel::<peerId>::<channelId>`.
 *
 * Split on the separator rather than a fixed index so peer ids containing a
 * colon (which the backend allows) cannot corrupt the result.
 */
export function parseChannelKey(key: string): ParsedChannelKey | null {
  if (!isChannelKey(key)) return null;

  const rest = key.slice(`${CHANNEL_PREFIX}${CHANNEL_SEPARATOR}`.length);
  const separatorIndex = rest.indexOf(CHANNEL_SEPARATOR);
  if (separatorIndex <= 0) return null;

  const peerId = rest.slice(0, separatorIndex);
  const channelId = rest.slice(separatorIndex + CHANNEL_SEPARATOR.length);
  if (!peerId || !channelId) return null;

  return { peerId, channelId };
}

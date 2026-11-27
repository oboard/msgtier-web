/**
 * Conversation key + markdown rendering tests.
 *
 * The channel key format must match the backend's `channel_target_id`
 * exactly, because history is looked up by that string.
 */

import { expect, test } from "vite-plus/test";

import { channelKey, isChannelKey, parseChannelKey } from "../src/lib/conversation.ts";
import { renderChatMarkdown } from "../src/lib/markdown.ts";

test("channel keys round-trip through parse", () => {
  const key = channelKey("oboard-server", "ch1");
  expect(key).toBe("channel::oboard-server::ch1");
  expect(isChannelKey(key)).toBe(true);

  const parsed = parseChannelKey(key);
  expect(parsed).toEqual({ peerId: "oboard-server", channelId: "ch1" });
});

test("channel ids containing the separator still parse correctly", () => {
  // Split on the first separator only, so a channel id may itself contain `::`.
  const key = channelKey("peer-a", "ns::sess-1");
  const parsed = parseChannelKey(key);
  expect(parsed?.peerId).toBe("peer-a");
  expect(parsed?.channelId).toBe("ns::sess-1");
});

test("non-channel keys are rejected", () => {
  expect(isChannelKey("broadcast")).toBe(false);
  expect(isChannelKey("oboard-mac")).toBe(false);
  expect(parseChannelKey("broadcast")).toBe(null);
  expect(parseChannelKey("channel::only-peer")).toBe(null);
  expect(parseChannelKey("channel::::chan")).toBe(null);
});

test("markdown escapes HTML before adding any markup", () => {
  const html = renderChatMarkdown('<script>alert("x")</script>');
  expect(html).not.toContain("<script>");
  expect(html.includes("&lt;script&gt;")).toBe(true);
});

test("markdown escapes attribute-breaking input in links", () => {
  const html = renderChatMarkdown("[click](javascript:alert(1))");
  // The dangerous scheme is neutralised to `#`.
  expect(html).not.toContain("javascript:alert");
  expect(html.includes('href="#"')).toBe(true);
});

test("markdown keeps http and mailto links", () => {
  const http = renderChatMarkdown("[docs](https://example.com/a)");
  expect(http.includes('href="https://example.com/a"')).toBe(true);
  expect(http.includes('rel="noreferrer noopener"')).toBe(true);

  const mail = renderChatMarkdown("[mail](mailto:a@b.com)");
  expect(mail.includes('href="mailto:a@b.com"')).toBe(true);
});

test("markdown renders inline emphasis and code", () => {
  const html = renderChatMarkdown("**bold** and *italic* and `code`");
  expect(html.includes("<strong>bold</strong>")).toBe(true);
  expect(html.includes("<em>italic</em>")).toBe(true);
  expect(html.includes("<code")).toBe(true);
  expect(html.includes("code</code>")).toBe(true);
});

test("markdown renders a fenced code block without interpreting its contents", () => {
  const html = renderChatMarkdown("```js\nconst a = '<b>';\n```");
  expect(html.includes("<pre")).toBe(true);
  // Contents are escaped, so the tag is inert.
  expect(html.includes("&lt;b&gt;")).toBe(true);
  expect(!html.includes("<b>")).toBe(true);
});

test("markdown renders unordered and ordered lists", () => {
  const ul = renderChatMarkdown("- one\n- two");
  expect(ul.includes("<ul")).toBe(true);
  expect((ul.match(/<li>/g) ?? []).length).toBe(2);

  const ol = renderChatMarkdown("1. first\n2. second");
  expect(ol.includes("<ol")).toBe(true);
  expect((ol.match(/<li>/g) ?? []).length).toBe(2);
});

test("markdown closes an unterminated code fence", () => {
  const html = renderChatMarkdown("```\nunclosed");
  expect(html.includes("<pre")).toBe(true);
  expect(html.includes("unclosed")).toBe(true);
});

test("plain prose becomes paragraphs", () => {
  const html = renderChatMarkdown("hello world");
  expect(html.includes("<p")).toBe(true);
  expect(html.includes("hello world")).toBe(true);
});

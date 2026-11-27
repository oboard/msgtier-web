/**
 * Markdown-lite renderer for chat bubbles.
 *
 * Renders to sanitized HTML: every input is escaped *before* any markup is
 * introduced, and link hrefs are restricted to safe schemes. This is the same
 * contract the previous hand-written renderer aimed for, extracted so it can be
 * unit tested in isolation.
 */

const escapeHtml = (input: string): string =>
  input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** Only http(s) and mailto links survive; everything else becomes inert. */
function safeHref(href: string): string {
  return /^(https?:|mailto:)/i.test(href) ? href : "#";
}

const INLINE_CODE = "px-1 py-0.5 rounded bg-base-200 font-mono text-[0.92em]";
const LINK = "text-primary underline underline-offset-2 hover:no-underline";
const CODE_BLOCK =
  "bg-base-200 rounded-field p-2.5 overflow-x-auto my-1.5 border border-base-300/60";

function renderInline(input: string): string {
  let html = escapeHtml(input);
  html = html.replace(/`([^`]+)`/g, `<code class="${INLINE_CODE}">$1</code>`);
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  html = html.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m, text: string, href: string) =>
      `<a class="${LINK}" href="${safeHref(href)}" target="_blank" rel="noreferrer noopener">${text}</a>`,
  );
  // Bare URLs, but not ones already inside an href attribute.
  html = html.replace(
    /(?<!href=")(?<!">)(https?:\/\/[^\s<"]+)/g,
    (url) =>
      `<a class="${LINK}" href="${safeHref(url)}" target="_blank" rel="noreferrer noopener">${url}</a>`,
  );
  return html;
}

/**
 * Convert chat text to HTML. Supports fenced code, headings, blockquotes,
 * lists, and inline emphasis — enough for agent replies without pulling in a
 * full markdown parser.
 */
export function renderChatMarkdown(input: string): string {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let listKind: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listKind) {
      out.push(`</${listKind}>`);
      listKind = null;
    }
  };

  const flushCode = () => {
    const lang = codeLang
      ? `<div class="text-[9px] uppercase tracking-wide text-base-content/40 mb-1">${escapeHtml(codeLang)}</div>`
      : "";
    out.push(
      `<div class="${CODE_BLOCK}">${lang}<pre class="text-[11.5px] leading-relaxed whitespace-pre"><code>${escapeHtml(codeLines.join("\n"))}</code></pre></div>`,
    );
    codeLines = [];
    codeLang = "";
  };

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      closeList();
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        inCode = true;
        codeLang = line.trim().slice(3).trim();
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = Math.min(heading[1].length, 4);
      const sizes = ["text-[15px]", "text-[14px]", "text-[13px]", "text-[12.5px]"];
      out.push(
        `<div class="font-semibold ${sizes[level - 1]} my-1.5">${renderInline(heading[2])}</div>`,
      );
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      closeList();
      out.push(
        `<blockquote class="border-l-2 border-line-strong pl-2.5 my-1 text-base-content/80 italic">${renderInline(quote[1])}</blockquote>`,
      );
      continue;
    }

    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (ordered) {
      if (listKind !== "ol") {
        closeList();
        out.push('<ol class="list-decimal pl-4 my-1 space-y-0.5">');
        listKind = "ol";
      }
      out.push(`<li>${renderInline(ordered[1])}</li>`);
      continue;
    }

    const unordered = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (unordered) {
      if (listKind !== "ul") {
        closeList();
        out.push('<ul class="list-disc pl-4 my-1 space-y-0.5">');
        listKind = "ul";
      }
      out.push(`<li>${renderInline(unordered[1])}</li>`);
      continue;
    }

    closeList();
    out.push(`<p class="my-0.5 leading-relaxed">${renderInline(line)}</p>`);
  }

  closeList();
  if (inCode) flushCode();

  return out.join("");
}

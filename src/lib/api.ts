/**
 * Typed HTTP client.
 *
 * Centralizes the `/api` base path, JSON decoding, and — importantly — the
 * backend's error envelope (`{ error, message }`) so callers get a readable
 * message instead of an opaque status code.
 *
 * The base path is module state rather than a Vue import, which keeps this
 * file free of framework dependencies and therefore directly testable in Node.
 */

let basePath = "/api";

/** Override the API base path (used at boot, and by tests). */
export function setApiBase(path: string): void {
  basePath = path;
}

export function getApiBase(): string {
  return basePath;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface ErrorEnvelope {
  error?: unknown;
  message?: unknown;
}

async function readError(response: Response): Promise<ApiError> {
  let detail = "";
  let code: string | null = null;
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as ErrorEnvelope;
        if (typeof parsed.message === "string") detail = parsed.message;
        if (typeof parsed.error === "string") code = parsed.error;
        if (!detail && code) detail = code;
      } catch {
        // Proxies and the framework emit plain text (e.g. HTTP 413).
        detail = text.slice(0, 300);
      }
    }
  } catch {
    /* body already consumed or unreadable */
  }
  return new ApiError(
    detail || `HTTP ${response.status} ${response.statusText}`.trim(),
    response.status,
    code,
  );
}

async function parseJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw await readError(response);
  return (await response.json()) as T;
}

function url(path: string): string {
  const base = basePath.replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url(path), {
    method: "GET",
    headers: { Accept: "application/json" },
    ...init,
  });
  return parseJson<T>(response);
}

export async function postJson<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  const response = await fetch(url(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    ...init,
  });
  return parseJson<T>(response);
}

export async function patchJson<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  const response = await fetch(url(path), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    ...init,
  });
  return parseJson<T>(response);
}

export async function deleteJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url(path), {
    method: "DELETE",
    headers: { Accept: "application/json" },
    ...init,
  });
  return parseJson<T>(response);
}

/** POST returning raw text — used for the script runner, which streams stdout. */
export async function postText(
  path: string,
  body: string,
  headers: Record<string, string>,
): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetch(url(path), {
    method: "POST",
    headers: { "Content-Type": "text/plain", ...headers },
    body,
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, text };
}

/**
 * Upload a blob and return its object id.
 *
 * Server errors are surfaced with their real reason: a full upload directory
 * returns a JSON `message`, while a proxy rejects an oversized body with plain
 * text, and both must reach the user.
 */
export async function uploadObject(file: Blob): Promise<string> {
  const response = await fetch(url("/object"), { method: "POST", body: file });

  if (!response.ok) {
    throw await readError(response);
  }

  const result = (await response.json()) as unknown;
  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    typeof (result as { id: unknown }).id !== "string" ||
    !(result as { id: string }).id.trim()
  ) {
    throw new ApiError("Upload response did not contain a valid object id", 200);
  }
  return (result as { id: string }).id;
}

/** Build a download URL for an object message. */
export function objectUrl(objectId: string, peerId: string, filename: string): string {
  const params = new URLSearchParams({
    peer: peerId,
    filename,
  });
  return url(`/object/${encodeURIComponent(objectId)}?${params.toString()}`);
}

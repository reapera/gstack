/**
 * ComfyUI HTTP client — prompt submission, history polling, image download.
 *
 * Mirrors design/src/daemon-client.ts's fetch pattern: plain fetch() calls,
 * typed results, a friendlier error surface than a raw fetch stack trace.
 * ComfyUI itself is the "daemon" here — an external process the user already
 * has running, not something this client spawns or manages.
 */

export interface ComfyUIClientOptions {
  /** Default: 127.0.0.1 */
  host?: string;
  /** Default: 8188 */
  port?: number;
  /** Total time to wait for a job to finish. Default: 120_000ms (120s). */
  timeoutMs?: number;
  /** History poll interval. Default: 500ms. Overridable for tests. */
  pollIntervalMs?: number;
}

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8188;
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_INTERVAL_MS = 500;

export interface ComfyUIImageRef {
  filename: string;
  subfolder: string;
  type: string;
}

export interface ComfyUIHistoryEntry {
  outputs: Record<string, { images?: ComfyUIImageRef[] }>;
}

/** Raised when ComfyUI can't be reached at the configured host:port. */
export class ComfyUIUnreachableError extends Error {
  constructor(host: string, port: number, cause?: unknown) {
    super(`ComfyUI not reachable at ${host}:${port} — is it running?`);
    this.name = "ComfyUIUnreachableError";
    if (cause !== undefined) this.cause = cause;
  }
}

/** Raised when a job doesn't complete within the configured timeout. */
export class ComfyUITimeoutError extends Error {
  constructor(promptId: string, timeoutMs: number) {
    super(`ComfyUI generation timed out after ${timeoutMs}ms (prompt_id=${promptId})`);
    this.name = "ComfyUITimeoutError";
  }
}

function resolveBase(opts: ComfyUIClientOptions): { host: string; port: number } {
  return { host: opts.host ?? DEFAULT_HOST, port: opts.port ?? DEFAULT_PORT };
}

/** POST the workflow to /prompt. Returns the queued job's prompt_id. */
export async function queuePrompt(
  workflow: Record<string, unknown>,
  opts: ComfyUIClientOptions = {},
): Promise<{ promptId: string }> {
  const { host, port } = resolveBase(opts);
  const clientId = crypto.randomUUID();

  let resp: Response;
  try {
    resp = await fetch(`http://${host}:${port}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    });
  } catch (err) {
    throw new ComfyUIUnreachableError(host, port, err);
  }

  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`ComfyUI /prompt rejected the workflow (HTTP ${resp.status}): ${text.slice(0, 300)}`);
  }

  const data = (await resp.json()) as { prompt_id?: string };
  if (!data.prompt_id) {
    throw new Error("ComfyUI /prompt response is missing prompt_id");
  }
  return { promptId: data.prompt_id };
}

/** Poll /history/<promptId> until it reports outputs, or throw on timeout. */
export async function pollHistory(
  promptId: string,
  opts: ComfyUIClientOptions = {},
): Promise<ComfyUIHistoryEntry> {
  const { host, port } = resolveBase(opts);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;

  while (true) {
    let resp: Response;
    try {
      resp = await fetch(`http://${host}:${port}/history/${promptId}`);
    } catch (err) {
      throw new ComfyUIUnreachableError(host, port, err);
    }

    if (resp.ok) {
      const data = (await resp.json()) as Record<string, ComfyUIHistoryEntry>;
      const entry = data[promptId];
      if (entry && entry.outputs) return entry;
    }

    if (Date.now() >= deadline) {
      throw new ComfyUITimeoutError(promptId, timeoutMs);
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

/** Download the rendered image via /view. Returns raw bytes. */
export async function viewImage(
  image: ComfyUIImageRef,
  opts: ComfyUIClientOptions = {},
): Promise<Buffer> {
  const { host, port } = resolveBase(opts);
  const params = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? "",
    type: image.type ?? "output",
  });

  let resp: Response;
  try {
    resp = await fetch(`http://${host}:${port}/view?${params.toString()}`);
  } catch (err) {
    throw new ComfyUIUnreachableError(host, port, err);
  }

  if (!resp.ok) {
    throw new Error(`ComfyUI /view failed (HTTP ${resp.status}) for ${image.filename}`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

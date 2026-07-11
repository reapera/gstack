import { afterEach, describe, expect, test } from "bun:test";
import {
  ComfyUITimeoutError,
  ComfyUIUnreachableError,
  pollHistory,
  queuePrompt,
  viewImage,
} from "../src/client";

let server: ReturnType<typeof Bun.serve> | null = null;

afterEach(() => {
  server?.stop(true);
  server = null;
});

describe("queuePrompt", () => {
  test("posts the workflow to /prompt and returns prompt_id", async () => {
    let receivedBody: any = null;
    server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        if (req.method === "POST" && new URL(req.url).pathname === "/prompt") {
          receivedBody = await req.json();
          return Response.json({ prompt_id: "abc-123" });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const result = await queuePrompt({ "1": { class_type: "Foo" } }, { port: server.port });
    expect(result.promptId).toBe("abc-123");
    expect(receivedBody.prompt).toEqual({ "1": { class_type: "Foo" } });
    expect(typeof receivedBody.client_id).toBe("string");
  });

  test("throws with HTTP status when ComfyUI rejects the workflow", async () => {
    server = Bun.serve({
      port: 0,
      fetch: () => new Response("bad workflow: missing required input", { status: 400 }),
    });

    await expect(queuePrompt({}, { port: server.port })).rejects.toThrow(/HTTP 400/);
  });

  test("throws ComfyUIUnreachableError when nothing is listening", async () => {
    // Port 1 is a privileged/reserved port unlikely to have a listener.
    await expect(queuePrompt({}, { port: 1 })).rejects.toBeInstanceOf(ComfyUIUnreachableError);
  });
});

describe("pollHistory", () => {
  test("resolves once /history/<id> reports outputs", async () => {
    let callCount = 0;
    server = Bun.serve({
      port: 0,
      fetch: () => {
        callCount++;
        if (callCount < 3) return Response.json({});
        return Response.json({
          "job-1": { outputs: { "9": { images: [{ filename: "out.png", subfolder: "", type: "output" }] } } },
        });
      },
    });

    const result = await pollHistory("job-1", { port: server.port, pollIntervalMs: 5, timeoutMs: 2000 });
    expect(result.outputs["9"].images?.[0].filename).toBe("out.png");
    expect(callCount).toBeGreaterThanOrEqual(3);
  });

  test("throws ComfyUITimeoutError when the job never completes in time", async () => {
    server = Bun.serve({
      port: 0,
      fetch: () => Response.json({}),
    });

    await expect(
      pollHistory("job-stuck", { port: server.port, pollIntervalMs: 5, timeoutMs: 50 }),
    ).rejects.toBeInstanceOf(ComfyUITimeoutError);
  });

  test("throws ComfyUIUnreachableError when ComfyUI is not reachable", async () => {
    await expect(
      pollHistory("job-1", { port: 1, pollIntervalMs: 5, timeoutMs: 200 }),
    ).rejects.toBeInstanceOf(ComfyUIUnreachableError);
  });
});

describe("viewImage", () => {
  test("downloads image bytes via /view", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]); // PNG magic bytes
    server = Bun.serve({
      port: 0,
      fetch: (req) => {
        const url = new URL(req.url);
        expect(url.pathname).toBe("/view");
        expect(url.searchParams.get("filename")).toBe("out.png");
        return new Response(bytes);
      },
    });

    const buf = await viewImage({ filename: "out.png", subfolder: "", type: "output" }, { port: server.port });
    expect(Buffer.from(bytes).equals(buf)).toBe(true);
  });

  test("throws when /view responds non-OK", async () => {
    server = Bun.serve({
      port: 0,
      fetch: () => new Response("not found", { status: 404 }),
    });

    await expect(
      viewImage({ filename: "missing.png", subfolder: "", type: "output" }, { port: server.port }),
    ).rejects.toThrow(/HTTP 404/);
  });
});

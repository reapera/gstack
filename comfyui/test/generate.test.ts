import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import { generate } from "../src/generate";

let server: ReturnType<typeof Bun.serve> | null = null;
let tmpDir: string;

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function sampleWorkflowPath(dir: string): string {
  const workflow = {
    "6": {
      class_type: "CLIPTextEncode",
      _meta: { title: "Positive Prompt" },
      inputs: { text: "a photo of a cat" },
    },
    "9": {
      class_type: "SaveImage",
      _meta: { title: "Save Image" },
      inputs: {},
    },
  };
  const p = path.join(dir, "workflow.json");
  fs.writeFileSync(p, JSON.stringify(workflow));
  return p;
}

/** A mock ComfyUI serving /prompt, /history/<id>, /view. */
function startMockComfyUI(opts: { onPrompt?: (body: any) => void; emptyOutputs?: boolean } = {}) {
  let queuedPromptId = "";
  let historyRequests = 0;
  return Bun.serve({
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/prompt") {
        const body = (await req.json()) as any;
        opts.onPrompt?.(body);
        queuedPromptId = "prompt-xyz";
        return Response.json({ prompt_id: queuedPromptId });
      }
      if (req.method === "GET" && url.pathname.startsWith("/history/")) {
        historyRequests++;
        if (historyRequests < 2) return Response.json({});
        if (opts.emptyOutputs) {
          return Response.json({ [queuedPromptId]: { outputs: {} } });
        }
        return Response.json({
          [queuedPromptId]: {
            outputs: { "9": { images: [{ filename: "result.png", subfolder: "", type: "output" }] } },
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/view") {
        return new Response(PNG_BYTES);
      }
      return new Response("not found", { status: 404 });
    },
  });
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gstack-comfyui-test-"));
});

afterEach(() => {
  server?.stop(true);
  server = null;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("generate", () => {
  test("submits, polls, downloads, and writes the output image", async () => {
    server = startMockComfyUI();
    const workflowPath = sampleWorkflowPath(tmpDir);
    const outPath = path.join(tmpDir, "out", "sprite.png");

    const result = await generate({
      workflow: workflowPath,
      out: outPath,
      port: server.port,
      pollIntervalMs: 5,
      timeoutMs: 2000,
    });

    expect(result.outputPath).toBe(outPath);
    expect(result.promptId).toBe("prompt-xyz");
    expect(fs.existsSync(outPath)).toBe(true);
    expect(Buffer.from(PNG_BYTES).equals(fs.readFileSync(outPath))).toBe(true);
  });

  test("applies --param overrides so only the targeted node changes in the submitted workflow", async () => {
    let sentWorkflow: any = null;
    server = startMockComfyUI({ onPrompt: (body) => { sentWorkflow = body.prompt; } });
    const workflowPath = sampleWorkflowPath(tmpDir);
    const outPath = path.join(tmpDir, "sprite.png");

    await generate({
      workflow: workflowPath,
      out: outPath,
      port: server.port,
      pollIntervalMs: 5,
      timeoutMs: 2000,
      params: ["Positive Prompt.text=a robot"],
    });

    expect(sentWorkflow["6"].inputs.text).toBe("a robot");
    // Unrelated node untouched.
    expect(sentWorkflow["9"]).toEqual({ class_type: "SaveImage", _meta: { title: "Save Image" }, inputs: {} });
  });

  test("throws a clear error when the job completes with no output image", async () => {
    server = startMockComfyUI({ emptyOutputs: true });
    const workflowPath = sampleWorkflowPath(tmpDir);
    const outPath = path.join(tmpDir, "sprite.png");

    await expect(
      generate({ workflow: workflowPath, out: outPath, port: server.port, pollIntervalMs: 5, timeoutMs: 2000 }),
    ).rejects.toThrow(/no output image/);
  });
});

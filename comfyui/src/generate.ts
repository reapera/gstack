/**
 * Generate an image via a local ComfyUI instance: load a workflow JSON,
 * apply named-node param overrides, submit, poll for completion, download
 * the output image, write it to disk.
 */

import fs from "fs";
import path from "path";
import { pollHistory, queuePrompt, viewImage, type ComfyUIClientOptions, type ComfyUIImageRef } from "./client";
import { applyParamOverrides, parseParamOverride, type Workflow } from "./workflow";

export interface GenerateOptions extends ComfyUIClientOptions {
  /** Path to the workflow JSON file. */
  workflow: string;
  /** Path to write the output image. */
  out: string;
  /** Raw `--param NodeTitle.field=value` strings. */
  params?: string[];
}

export interface GenerateResult {
  outputPath: string;
  promptId: string;
}

function loadWorkflow(workflowPath: string): Workflow {
  const raw = fs.readFileSync(workflowPath, "utf-8");
  try {
    return JSON.parse(raw) as Workflow;
  } catch (err) {
    throw new Error(`Failed to parse workflow JSON at ${workflowPath}: ${(err as Error).message}`);
  }
}

function findFirstImage(history: { outputs: Record<string, { images?: ComfyUIImageRef[] }> }): ComfyUIImageRef | null {
  for (const nodeOutput of Object.values(history.outputs)) {
    if (nodeOutput.images && nodeOutput.images.length > 0) return nodeOutput.images[0];
  }
  return null;
}

export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  const workflow = loadWorkflow(options.workflow);

  const overrides = (options.params ?? []).map(parseParamOverride);
  const finalWorkflow = overrides.length > 0 ? applyParamOverrides(workflow, overrides) : workflow;

  const clientOpts: ComfyUIClientOptions = {
    host: options.host,
    port: options.port,
    timeoutMs: options.timeoutMs,
    pollIntervalMs: options.pollIntervalMs,
  };

  const { promptId } = await queuePrompt(finalWorkflow, clientOpts);
  const history = await pollHistory(promptId, clientOpts);

  const image = findFirstImage(history);
  if (!image) {
    throw new Error(`ComfyUI job ${promptId} completed with no output image`);
  }

  const imageBuffer = await viewImage(image, clientOpts);
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, imageBuffer);

  return { outputPath: options.out, promptId };
}

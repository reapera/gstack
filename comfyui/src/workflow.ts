/**
 * Named-node parameter overrides for a ComfyUI workflow JSON.
 *
 * The workflow is treated as opaque except for `--param` overrides, which
 * target a single input field on a single node, matched by the node's
 * `_meta.title` (the human-readable title ComfyUI's UI export tags every
 * node with). Everything else in the workflow passes through unmodified.
 */

export interface ParamOverride {
  nodeTitle: string;
  field: string;
  value: string;
}

export interface WorkflowNode {
  class_type?: string;
  _meta?: { title?: string };
  inputs?: Record<string, unknown>;
}

export type Workflow = Record<string, WorkflowNode>;

/** Parses a raw `--param` value: `"NodeTitle.field=value"`. */
export function parseParamOverride(raw: string): ParamOverride {
  const eqIdx = raw.indexOf("=");
  if (eqIdx === -1) {
    throw new Error(`Invalid --param "${raw}" — expected "NodeTitle.field=value"`);
  }
  const key = raw.slice(0, eqIdx);
  const value = raw.slice(eqIdx + 1);
  const dotIdx = key.lastIndexOf(".");
  if (dotIdx === -1) {
    throw new Error(`Invalid --param "${raw}" — expected "NodeTitle.field=value"`);
  }
  const nodeTitle = key.slice(0, dotIdx);
  const field = key.slice(dotIdx + 1);
  if (!nodeTitle || !field) {
    throw new Error(`Invalid --param "${raw}" — expected "NodeTitle.field=value"`);
  }
  return { nodeTitle, field, value };
}

/** Coerce the raw string override to match the existing field's type. */
function coerceValue(raw: string, existing: unknown): string | number | boolean {
  if (typeof existing === "number") {
    const n = Number(raw);
    return Number.isNaN(n) ? raw : n;
  }
  if (typeof existing === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
  }
  return raw;
}

/**
 * Applies each override to a deep copy of the workflow. Only the targeted
 * node's targeted input field is modified; everything else is passed
 * through unmodified. Throws if a named node or field doesn't exist.
 */
export function applyParamOverrides(workflow: Workflow, overrides: ParamOverride[]): Workflow {
  const result: Workflow = structuredClone(workflow);

  const titleToId = new Map<string, string>();
  for (const [nodeId, node] of Object.entries(result)) {
    const title = node?._meta?.title;
    if (typeof title === "string") titleToId.set(title, nodeId);
  }

  for (const ov of overrides) {
    const nodeId = titleToId.get(ov.nodeTitle);
    if (!nodeId) {
      throw new Error(`No node titled "${ov.nodeTitle}" found in workflow`);
    }
    const node = result[nodeId];
    if (!node.inputs || !(ov.field in node.inputs)) {
      throw new Error(`Node "${ov.nodeTitle}" has no input field "${ov.field}"`);
    }
    node.inputs[ov.field] = coerceValue(ov.value, node.inputs[ov.field]);
  }

  return result;
}

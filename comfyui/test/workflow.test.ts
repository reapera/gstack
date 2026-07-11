import { describe, expect, test } from "bun:test";
import { applyParamOverrides, parseParamOverride, type Workflow } from "../src/workflow";

function sampleWorkflow(): Workflow {
  return {
    "3": {
      class_type: "KSampler",
      _meta: { title: "KSampler" },
      inputs: { seed: 42, steps: 20, cfg: 8, denoise: 1.0 },
    },
    "6": {
      class_type: "CLIPTextEncode",
      _meta: { title: "Positive Prompt" },
      inputs: { text: "a photo of a cat" },
    },
    "7": {
      class_type: "CLIPTextEncode",
      _meta: { title: "Negative Prompt" },
      inputs: { text: "blurry" },
    },
  };
}

describe("parseParamOverride", () => {
  test("parses NodeTitle.field=value", () => {
    expect(parseParamOverride("Positive Prompt.text=a dog")).toEqual({
      nodeTitle: "Positive Prompt",
      field: "text",
      value: "a dog",
    });
  });

  test("preserves '=' characters inside the value", () => {
    expect(parseParamOverride("KSampler.seed=a=b=c")).toEqual({
      nodeTitle: "KSampler",
      field: "seed",
      value: "a=b=c",
    });
  });

  test("throws when '=' is missing", () => {
    expect(() => parseParamOverride("KSampler.seed")).toThrow(/expected "NodeTitle.field=value"/);
  });

  test("throws when '.' is missing before '='", () => {
    expect(() => parseParamOverride("KSampler=42")).toThrow(/expected "NodeTitle.field=value"/);
  });
});

describe("applyParamOverrides", () => {
  test("modifies only the targeted node's input field", () => {
    const wf = sampleWorkflow();
    const result = applyParamOverrides(wf, [{ nodeTitle: "Positive Prompt", field: "text", value: "a robot" }]);
    expect(result["6"].inputs?.text).toBe("a robot");
    // Everything else passed through unmodified.
    expect(result["7"].inputs?.text).toBe("blurry");
    expect(result["3"].inputs).toEqual(wf["3"].inputs);
  });

  test("does not mutate the input workflow (deep copy)", () => {
    const wf = sampleWorkflow();
    applyParamOverrides(wf, [{ nodeTitle: "Positive Prompt", field: "text", value: "a robot" }]);
    expect(wf["6"].inputs?.text).toBe("a photo of a cat");
  });

  test("coerces numeric overrides to match the existing field's type", () => {
    const wf = sampleWorkflow();
    const result = applyParamOverrides(wf, [{ nodeTitle: "KSampler", field: "seed", value: "99" }]);
    expect(result["3"].inputs?.seed).toBe(99);
    expect(typeof result["3"].inputs?.seed).toBe("number");
  });

  test("applies multiple overrides across different nodes", () => {
    const wf = sampleWorkflow();
    const result = applyParamOverrides(wf, [
      { nodeTitle: "Positive Prompt", field: "text", value: "a robot" },
      { nodeTitle: "Negative Prompt", field: "text", value: "low quality" },
    ]);
    expect(result["6"].inputs?.text).toBe("a robot");
    expect(result["7"].inputs?.text).toBe("low quality");
  });

  test("throws when the named node does not exist", () => {
    const wf = sampleWorkflow();
    expect(() =>
      applyParamOverrides(wf, [{ nodeTitle: "Nonexistent Node", field: "text", value: "x" }]),
    ).toThrow(/No node titled "Nonexistent Node"/);
  });

  test("throws when the field does not exist on the named node", () => {
    const wf = sampleWorkflow();
    expect(() =>
      applyParamOverrides(wf, [{ nodeTitle: "Positive Prompt", field: "nope", value: "x" }]),
    ).toThrow(/has no input field "nope"/);
  });
});

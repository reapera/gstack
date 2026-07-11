import { describe, test, expect } from "bun:test";
import { parseEntries, appendEntry, type CharacterEntry, type WorldFactEntry, type PlotTimelineEntry } from "../lib/story-world-state";

describe("story-world-state: parseEntries", () => {
  test("empty text parses to []", () => {
    expect(parseEntries("", "characters")).toEqual([]);
    expect(parseEntries("   \n  ", "world-facts")).toEqual([]);
  });

  test("comment-only text parses to []", () => {
    expect(parseEntries("# characters.yaml — managed by /godot-story.\n", "characters")).toEqual([]);
  });

  test("parses a valid characters.yaml fixture", () => {
    const yaml = `- id: mira
  name: Mira
  traits: [left-handed, distrustful of authority]
  established_facts:
    - fact: "left-handed"
      source: "story/plot-timeline.yaml#intro-scene"
`;
    const entries = parseEntries(yaml, "characters") as CharacterEntry[];
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe("mira");
    expect(entries[0].name).toBe("Mira");
    expect(entries[0].traits).toEqual(["left-handed", "distrustful of authority"]);
    expect(entries[0].established_facts).toEqual([
      { fact: "left-handed", source: "story/plot-timeline.yaml#intro-scene" },
    ]);
  });

  test("parses a valid world-facts.yaml fixture", () => {
    const yaml = `- id: the-collapse
  fact: "The Collapse happened 200 years before the game's present day"
  established_in: "opening cutscene"
`;
    const entries = parseEntries(yaml, "world-facts") as WorldFactEntry[];
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe("the-collapse");
    expect(entries[0].established_in).toBe("opening cutscene");
  });

  test("parses a valid plot-timeline.yaml fixture", () => {
    const yaml = `- id: intro-scene
  order: 1
  summary: "Mira discovers the ruined archive"
  characters: [mira]
  facts_established: [mira-left-handed]
`;
    const entries = parseEntries(yaml, "plot-timeline") as PlotTimelineEntry[];
    expect(entries).toHaveLength(1);
    expect(entries[0].order).toBe(1);
    expect(entries[0].characters).toEqual(["mira"]);
  });

  test("rejects malformed YAML syntax with a clear error", () => {
    const broken = `- id: mira\n  name: [unclosed`;
    expect(() => parseEntries(broken, "characters")).toThrow(/malformed YAML in characters file/);
  });

  test("rejects a non-list top-level shape", () => {
    const mapping = `id: mira\nname: Mira\n`;
    expect(() => parseEntries(mapping, "characters")).toThrow(/must be a YAML list at the top level/);
  });

  test("rejects an entry missing a required field", () => {
    const yaml = `- id: mira\n  traits: []\n  established_facts: []\n`; // missing name
    expect(() => parseEntries(yaml, "characters")).toThrow(/missing required string field "name"/);
  });
});

describe("story-world-state: appendEntry", () => {
  test("initializes an empty file with the first entry", () => {
    const entry: WorldFactEntry = { id: "the-collapse", fact: "The Collapse happened 200 years ago", established_in: "opening cutscene" };
    const result = appendEntry("", entry, "world-facts");
    const entries = parseEntries(result, "world-facts");
    expect(entries).toEqual([entry]);
    expect(result.startsWith("- id:")).toBe(true);
  });

  test("appends a character entry, preserving prior bytes verbatim as a prefix", () => {
    const before = `# characters.yaml — managed by /godot-story.\n- id: mira\n  name: Mira\n  traits: [left-handed]\n  established_facts: []\n`;
    const newEntry: CharacterEntry = {
      id: "kess",
      name: "Kess",
      traits: ["right-handed"],
      established_facts: [],
    };
    const result = appendEntry(before, newEntry, "characters");
    expect(result.startsWith(before)).toBe(true);

    const entries = parseEntries(result, "characters") as CharacterEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[0].id).toBe("mira");
    expect(entries[1]).toEqual(newEntry);
  });

  test("appends a world-fact entry with quoted apostrophes intact", () => {
    const before = `- id: the-collapse\n  fact: "The Collapse happened 200 years before the game's present day"\n  established_in: "opening cutscene"\n`;
    const newEntry: WorldFactEntry = {
      id: "the-flood",
      fact: "The Flood reshaped the coastline 50 years later",
      established_in: "chapter 2 dialogue",
    };
    const result = appendEntry(before, newEntry, "world-facts");
    const entries = parseEntries(result, "world-facts") as WorldFactEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[0].fact).toContain("game's present day");
    expect(entries[1]).toEqual(newEntry);
  });

  test("appends a plot-timeline entry with array fields formatted correctly", () => {
    const before = `- id: intro-scene\n  order: 1\n  summary: "Mira discovers the ruined archive"\n  characters: [mira]\n  facts_established: [mira-left-handed]\n`;
    const newEntry: PlotTimelineEntry = {
      id: "second-scene",
      order: 2,
      summary: "Mira and Kess find the collapsed tunnel",
      characters: ["mira", "kess"],
      facts_established: [],
    };
    const result = appendEntry(before, newEntry, "plot-timeline");
    const entries = parseEntries(result, "plot-timeline") as PlotTimelineEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[1]).toEqual(newEntry);
  });

  test("rejects appending an entry with a duplicate id", () => {
    const before = `- id: mira\n  name: Mira\n  traits: []\n  established_facts: []\n`;
    const dup: CharacterEntry = { id: "mira", name: "Mira Again", traits: [], established_facts: [] };
    expect(() => appendEntry(before, dup, "characters")).toThrow(/duplicate id "mira"/);
  });

  test("rejects appending a malformed entry (schema violation)", () => {
    const before = "";
    const bad = { id: "mira" } as unknown as CharacterEntry; // missing name/traits/established_facts
    expect(() => appendEntry(before, bad, "characters")).toThrow(/missing required string field "name"/);
  });

  test("appendEntry adds a trailing newline before the new block if missing", () => {
    const before = `- id: mira\n  name: Mira\n  traits: []\n  established_facts: []`; // no trailing \n
    const newEntry: CharacterEntry = { id: "kess", name: "Kess", traits: [], established_facts: [] };
    const result = appendEntry(before, newEntry, "characters");
    expect(result).toContain("established_facts: []\n- id: kess");
    const entries = parseEntries(result, "characters");
    expect(entries).toHaveLength(2);
  });
});

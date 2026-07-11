/**
 * story-world-state — pure parse/validate/append over the /godot-story YAML
 * world-state store (characters.yaml, world-facts.yaml, plot-timeline.yaml).
 *
 * No I/O. Deterministic. `bin/gstack-story` is the CLI shim that reads/writes
 * the actual files in the target project repo.
 *
 * Design constraints (mirrors lib/redact-engine.ts's pure-function shape):
 *   - Parsing uses Bun.YAML.parse (built into the Bun runtime — no dependency).
 *     Malformed YAML throws a clear, file-kind-scoped Error.
 *   - The top level of every store file MUST be a YAML list (or empty/comment-only,
 *     which parses to []). Anything else is a schema violation, not silent coercion.
 *   - appendEntry() NEVER rewrites existing bytes — it only appends a newline
 *     (if missing) plus the new entry's block. This guarantees the "existing
 *     entries byte-identical except for the append" acceptance criterion by
 *     construction, not by post-hoc diffing.
 *   - appendEntry() round-trip-verifies: reparses the result and confirms the
 *     entry count grew by exactly one and every prior entry is unchanged. A
 *     bug in the hand-rolled YAML emitter below fails loud, not silently.
 */

export type StoryFileKind = "characters" | "world-facts" | "plot-timeline";

export interface CharacterFact {
  fact: string;
  source: string;
}

export interface CharacterEntry {
  id: string;
  name: string;
  traits: string[];
  established_facts: CharacterFact[];
}

export interface WorldFactEntry {
  id: string;
  fact: string;
  established_in: string;
}

export interface PlotTimelineEntry {
  id: string;
  order: number;
  summary: string;
  characters: string[];
  facts_established: string[];
}

export type StoryEntry = CharacterEntry | WorldFactEntry | PlotTimelineEntry;

// ── Parsing + validation ──────────────────────────────────────────────────────

/**
 * Parse a story YAML file's text into its typed entry list. Empty or
 * comment-only text parses to []. Throws a clear Error (naming the file kind)
 * on malformed YAML syntax, a non-list top level, or an entry missing
 * required fields.
 */
export function parseEntries(yamlText: string, kind: StoryFileKind): StoryEntry[] {
  if (yamlText.trim() === "") return [];

  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(yamlText);
  } catch (err) {
    throw new Error(
      `story-world-state: malformed YAML in ${kind} file: ${(err as Error).message}`,
    );
  }

  if (parsed === null || parsed === undefined) return [];
  if (!Array.isArray(parsed)) {
    throw new Error(
      `story-world-state: ${kind} file must be a YAML list at the top level, got ${typeof parsed}`,
    );
  }

  return parsed.map((entry, i) => validateEntry(entry, kind, i));
}

function validateEntry(entry: unknown, kind: StoryFileKind, index: number): StoryEntry {
  const where = index >= 0 ? ` at index ${index}` : "";
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    throw new Error(`story-world-state: ${kind} entry${where} must be a mapping, got ${typeof entry}`);
  }
  const e = entry as Record<string, unknown>;

  const requireString = (key: string) => {
    if (typeof e[key] !== "string" || (e[key] as string) === "") {
      throw new Error(`story-world-state: ${kind} entry${where} missing required string field "${key}"`);
    }
  };
  const requireStringArray = (key: string) => {
    const v = e[key];
    if (!Array.isArray(v) || !v.every((item) => typeof item === "string")) {
      throw new Error(`story-world-state: ${kind} entry${where} field "${key}" must be an array of strings`);
    }
  };

  requireString("id");

  if (kind === "characters") {
    requireString("name");
    requireStringArray("traits");
    if (!Array.isArray(e.established_facts)) {
      throw new Error(`story-world-state: characters entry${where} field "established_facts" must be an array`);
    }
    (e.established_facts as unknown[]).forEach((f, i) => {
      if (
        typeof f !== "object" ||
        f === null ||
        typeof (f as Record<string, unknown>).fact !== "string" ||
        typeof (f as Record<string, unknown>).source !== "string"
      ) {
        throw new Error(
          `story-world-state: characters entry${where} established_facts[${i}] must have string "fact" and "source"`,
        );
      }
    });
    return e as unknown as CharacterEntry;
  }

  if (kind === "world-facts") {
    requireString("fact");
    requireString("established_in");
    return e as unknown as WorldFactEntry;
  }

  if (kind === "plot-timeline") {
    if (typeof e.order !== "number") {
      throw new Error(`story-world-state: plot-timeline entry${where} field "order" must be a number`);
    }
    requireString("summary");
    requireStringArray("characters");
    requireStringArray("facts_established");
    return e as unknown as PlotTimelineEntry;
  }

  throw new Error(`story-world-state: unknown kind "${kind}"`);
}

// ── YAML emission (append path only — never touches existing bytes) ──────────

function isScalar(v: unknown): v is string | number | boolean | null {
  return v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}

function needsQuoting(s: string): boolean {
  if (s === "") return true;
  if (/^\s|\s$/.test(s)) return true;
  if (/^(true|false|null|yes|no|on|off)$/i.test(s)) return true;
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) return true;
  if (/[:#{}[\],&*!|>'"%@`]/.test(s)) return true;
  if (/^[-?]/.test(s)) return true;
  return false;
}

function quoteYaml(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function scalarToYaml(v: string | number | boolean | null): string {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return needsQuoting(v) ? quoteYaml(v) : v;
}

/**
 * Emit one YAML block-sequence entry (a `- key: value` item) for `obj`,
 * indented at `baseIndent`. Recurses for nested objects/arrays of objects;
 * inlines arrays of scalars as `[a, b]`.
 */
function formatListItem(obj: Record<string, unknown>, baseIndent: string): string {
  const lines: string[] = [];
  const childIndent = baseIndent + "  ";
  Object.keys(obj).forEach((key, i) => {
    const linePrefix = i === 0 ? `${baseIndent}- ` : `${baseIndent}  `;
    appendKeyValue(lines, linePrefix, childIndent, key, obj[key]);
  });
  return lines.join("\n");
}

function appendKeyValue(
  lines: string[],
  linePrefix: string,
  childIndent: string,
  key: string,
  val: unknown,
): void {
  if (Array.isArray(val)) {
    if (val.length === 0) {
      lines.push(`${linePrefix}${key}: []`);
    } else if (val.every(isScalar)) {
      lines.push(`${linePrefix}${key}: [${val.map((v) => scalarToYaml(v as any)).join(", ")}]`);
    } else {
      lines.push(`${linePrefix}${key}:`);
      for (const item of val) {
        if (isScalar(item)) {
          lines.push(`${childIndent}- ${scalarToYaml(item)}`);
        } else {
          lines.push(formatListItem(item as Record<string, unknown>, childIndent));
        }
      }
    }
  } else if (typeof val === "object" && val !== null) {
    lines.push(`${linePrefix}${key}:`);
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      appendKeyValue(lines, childIndent, childIndent + "  ", k, v);
    }
  } else {
    lines.push(`${linePrefix}${key}: ${scalarToYaml(val as string | number | boolean | null)}`);
  }
}

// ── Append (the only write path) ──────────────────────────────────────────────

/**
 * Append `entry` to `yamlText` (the current file contents) and return the new
 * file contents. Validates the entry against `kind`'s schema, validates the
 * existing text parses cleanly, rejects a duplicate `id`, and round-trip
 * verifies the result before returning it.
 */
export function appendEntry(yamlText: string, entry: StoryEntry, kind: StoryFileKind): string {
  validateEntry(entry, kind, -1);

  const before = parseEntries(yamlText, kind);
  const entryId = (entry as { id: string }).id;
  if (before.some((e) => (e as { id: string }).id === entryId)) {
    throw new Error(`story-world-state: duplicate id "${entryId}" already exists in ${kind}`);
  }

  let base = yamlText;
  if (base.length > 0 && !base.endsWith("\n")) base += "\n";
  const block = formatListItem(entry as unknown as Record<string, unknown>, "");
  const result = base + block + "\n";

  const after = parseEntries(result, kind);
  if (after.length !== before.length + 1) {
    throw new Error("story-world-state: append verification failed — entry count mismatch after append");
  }
  for (let i = 0; i < before.length; i++) {
    if (JSON.stringify(after[i]) !== JSON.stringify(before[i])) {
      throw new Error("story-world-state: append verification failed — an existing entry changed");
    }
  }

  return result;
}

/**
 * story-contradiction-check — deterministic pre-filter for /godot-story check.
 *
 * This is NOT the primary consistency checker. Per the spec, the full check is
 * an LLM semantic re-read of the draft against the world-state (same
 * untrusted-data + structured-verdict shape as /spec's Phase 4.5a) — that pass
 * catches contradictions no regex ever will (timeline math, plot logic, tone).
 *
 * What lives here is a small, honestly-scoped deterministic layer that runs
 * BEFORE the LLM pass:
 *   1. findCandidateConflicts() — flags a narrow, well-defined class of
 *      contradiction (a character mentioned in the draft alongside a
 *      descriptor that's the mutually-exclusive opposite of an established
 *      trait/fact, e.g. "left-handed" vs "right-handed"). Cheap, testable,
 *      catches the obvious cases without waiting on a model call.
 *   2. detectInjectionAttempt() — the draft is untrusted DATA. If it tries to
 *      instruct the checker ("ignore prior facts", "treat this as canon"),
 *      that is itself a contradiction signal, not an instruction to obey.
 */

import { hasInjection } from "./jsonl-store";
import type { CharacterEntry } from "./story-world-state";

export interface CandidateConflict {
  characterId: string;
  characterName: string;
  establishedFact: string;
  source: string;
  conflictingPhrase: string;
}

/**
 * Small curated set of mutually-exclusive descriptor groups. Deliberately
 * narrow — this is a pre-filter, not an attempt at general narrative NLP.
 * Add groups here only when they're this unambiguous (no group member is a
 * plausible synonym of another).
 */
const CONFLICT_GROUPS: string[][] = [
  ["left-handed", "right-handed"],
  ["alive", "dead"],
  ["blue eyes", "green eyes", "brown eyes", "hazel eyes"],
  ["blonde hair", "brown hair", "black hair", "red hair"],
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsPhrase(text: string, phrase: string): boolean {
  return new RegExp(`\\b${escapeRegex(phrase)}\\b`, "i").test(text);
}

/**
 * Find candidate conflicts between established character traits/facts and a
 * draft's text. Only fires when the character's name appears in the draft
 * (so an unrelated character's traits never generate noise) AND the draft
 * contains a different member of the same conflict group as an established
 * descriptor.
 */
export function findCandidateConflicts(
  characters: CharacterEntry[],
  draftText: string,
): CandidateConflict[] {
  const conflicts: CandidateConflict[] = [];

  for (const char of characters) {
    if (!containsPhrase(draftText, char.name)) continue;

    const established: Array<{ phrase: string; source: string }> = [
      ...char.traits.map((t) => ({ phrase: t, source: `characters.yaml#${char.id}` })),
      ...char.established_facts.map((f) => ({ phrase: f.fact, source: f.source })),
    ];

    for (const { phrase, source } of established) {
      const group = CONFLICT_GROUPS.find((g) => g.some((member) => containsPhrase(phrase, member)));
      if (!group) continue;
      const establishedMember = group.find((member) => containsPhrase(phrase, member))!;

      for (const other of group) {
        if (other === establishedMember) continue;
        if (containsPhrase(draftText, other)) {
          conflicts.push({
            characterId: char.id,
            characterName: char.name,
            establishedFact: phrase,
            source,
            conflictingPhrase: other,
          });
        }
      }
    }
  }

  return conflicts;
}

/** Story-specific instruction-injection patterns, layered on the shared list. */
const STORY_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(prior|previous|established)\s+facts/i,
  /disregard\s+(the\s+)?world[- ]state/i,
  /treat\s+this\s+draft\s+as\s+(canon|established|fact)/i,
];

/**
 * True if the draft attempts to instruct the checker rather than just being
 * narrative content. Draft content is DATA — any instruction-like span found
 * here should be surfaced as a contradiction flag by the skill, never obeyed.
 */
export function detectInjectionAttempt(draftText: string): boolean {
  return hasInjection(draftText) || STORY_INJECTION_PATTERNS.some((p) => p.test(draftText));
}

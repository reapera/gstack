/**
 * Playthrough-script compiler.
 *
 * Compiles the English-ish step lists authored in `playtest-scripts/*.txt`
 * into the JSON action list `PlaytestDriver.gd` reads at startup. One
 * instruction per line; blank lines and `#` comments are ignored.
 *
 * Grammar:
 *   move <up|down|left|right> [duration]   hold a directional input (default 500ms)
 *   hold <action> <duration>               hold an arbitrary input action
 *   press <action>                         tap an arbitrary input action
 *   jump | interact | attack | crouch      bare aliases for common press actions
 *   wait <duration>                        no input, just advance time
 *   checkpoint: <label>                    take a screenshot, label the moment
 *
 * Durations are `<number>s` or `<number>ms` (e.g. "2s", "500ms").
 */

import * as fs from 'fs';
import * as path from 'path';

export type CompiledActionType = 'press' | 'hold' | 'wait' | 'checkpoint';

export interface CompiledAction {
  type: CompiledActionType;
  action?: string;
  duration_ms?: number;
  label?: string;
}

export interface CompiledScript {
  name: string;
  actions: CompiledAction[];
}

const DIRECTION_ACTIONS: Record<string, string> = {
  up: 'ui_up',
  down: 'ui_down',
  left: 'ui_left',
  right: 'ui_right',
};

const DEFAULT_ALIASES: Record<string, string> = {
  jump: 'jump',
  interact: 'interact',
  attack: 'attack',
  crouch: 'crouch',
};

const DEFAULT_MOVE_DURATION_MS = 500;

export function parseDuration(token: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(token);
  if (!match) {
    throw new Error(`Invalid duration "${token}" — expected a number followed by "s" or "ms" (e.g. "2s", "500ms")`);
  }
  const value = parseFloat(match[1]);
  return match[2] === 's' ? Math.round(value * 1000) : Math.round(value);
}

export function compilePlaythroughScript(source: string, name: string): CompiledScript {
  const actions: CompiledAction[] = [];
  const lines = source.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i].split('#')[0].trim();
    if (!line) continue;

    const checkpointMatch = /^checkpoint:\s*(.+)$/i.exec(line);
    if (checkpointMatch) {
      actions.push({ type: 'checkpoint', label: checkpointMatch[1].trim() });
      continue;
    }

    const parts = line.split(/\s+/);
    const verb = parts[0].toLowerCase();

    if (verb === 'wait') {
      if (parts.length !== 2) {
        throw new Error(`Line ${lineNo}: "wait" requires exactly one duration, e.g. "wait 1s"`);
      }
      actions.push({ type: 'wait', duration_ms: parseDuration(parts[1]) });
      continue;
    }

    if (verb === 'move') {
      if (parts.length < 2 || parts.length > 3) {
        throw new Error(`Line ${lineNo}: "move" requires a direction and optional duration, e.g. "move right 2s"`);
      }
      const direction = parts[1].toLowerCase();
      const godotAction = DIRECTION_ACTIONS[direction];
      if (!godotAction) {
        throw new Error(`Line ${lineNo}: unknown direction "${parts[1]}" — expected up, down, left, or right`);
      }
      const durationMs = parts.length === 3 ? parseDuration(parts[2]) : DEFAULT_MOVE_DURATION_MS;
      actions.push({ type: 'hold', action: godotAction, duration_ms: durationMs });
      continue;
    }

    if (verb === 'hold') {
      if (parts.length !== 3) {
        throw new Error(`Line ${lineNo}: "hold" requires an action name and duration, e.g. "hold jump 1s"`);
      }
      actions.push({ type: 'hold', action: parts[1], duration_ms: parseDuration(parts[2]) });
      continue;
    }

    if (verb === 'press') {
      if (parts.length !== 2) {
        throw new Error(`Line ${lineNo}: "press" requires exactly one action name, e.g. "press jump"`);
      }
      actions.push({ type: 'press', action: parts[1] });
      continue;
    }

    if (parts.length === 1) {
      // Bare word — treat as a press, resolving known aliases to their
      // canonical Godot input-action name and passing unknown words through
      // (the target project may define its own action names).
      actions.push({ type: 'press', action: DEFAULT_ALIASES[verb] ?? verb });
      continue;
    }

    throw new Error(`Line ${lineNo}: could not parse step "${line}"`);
  }

  return { name, actions };
}

export function compilePlaythroughScriptFile(scriptPath: string): CompiledScript {
  const source = fs.readFileSync(scriptPath, 'utf-8');
  const name = path.basename(scriptPath, path.extname(scriptPath));
  return compilePlaythroughScript(source, name);
}

// CLI: bun run godot-playtest/src/compile-script.ts <script.txt> [output.json]
if (import.meta.main) {
  const [scriptPath, outputPath] = process.argv.slice(2);
  if (!scriptPath) {
    console.error('Usage: compile-script.ts <script.txt> [output.json]');
    process.exit(1);
  }
  const compiled = compilePlaythroughScriptFile(scriptPath);
  const json = JSON.stringify(compiled, null, 2);
  if (outputPath) {
    fs.writeFileSync(outputPath, json);
    console.log(`Compiled ${compiled.actions.length} action(s) -> ${outputPath}`);
  } else {
    console.log(json);
  }
}

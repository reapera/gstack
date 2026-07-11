/**
 * Playtest run orchestrator — the CLI the SKILL.md drives.
 *
 * Runs one or more compiled playthrough scripts against a Godot project
 * off-screen, collects checkpoint screenshots + the clean/crash/hang
 * classification per script, and writes a structured run summary. This
 * step is deliberately dumb (no qualitative judgment) — the agent reads
 * the checkpoint screenshots afterward and writes the human-tester-style
 * findings, which `report.ts` then merges in to produce the final
 * markdown (spec Acceptance Criterion 2/3/4).
 *
 * Usage:
 *   bun run godot-playtest/src/run-playtest.ts \
 *     --godot <path-to-godot> --project <project-dir> --timeout <ms> \
 *     --screenshots <dir> --out <run-summary.json> \
 *     --script <name>:<compiled-actions.json> [--script <name2>:<compiled2.json> ...]
 */

import * as fs from 'fs';
import * as path from 'path';
import { launchGodotOffscreen, runGodotScript } from './launch';
import type { ExitCause, CheckpointCapture } from './report';

interface ScriptSpec {
  name: string;
  actionsPath: string;
}

interface RunOptions {
  godotPath: string;
  projectPath: string;
  timeoutMs: number;
  screenshotRoot: string;
  outPath: string;
  scripts: ScriptSpec[];
}

export interface ScriptRunSummary {
  scriptName: string;
  cause: ExitCause;
  timeoutMs: number;
  checkpoints: CheckpointCapture[];
}

export interface RunSummary {
  timestamp: string;
  runs: ScriptRunSummary[];
}

function parseArgs(argv: string[]): RunOptions {
  let godotPath = '';
  let projectPath = '';
  let timeoutMs = 120_000;
  let screenshotRoot = '';
  let outPath = '';
  const scripts: ScriptSpec[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--godot') { godotPath = argv[++i]; continue; }
    if (arg === '--project') { projectPath = argv[++i]; continue; }
    if (arg === '--timeout') { timeoutMs = parseInt(argv[++i], 10); continue; }
    if (arg === '--screenshots') { screenshotRoot = argv[++i]; continue; }
    if (arg === '--out') { outPath = argv[++i]; continue; }
    if (arg === '--script') {
      const value = argv[++i];
      const sep = value.indexOf(':');
      if (sep === -1) throw new Error(`--script must be "<name>:<actions.json>", got "${value}"`);
      scripts.push({ name: value.slice(0, sep), actionsPath: value.slice(sep + 1) });
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!godotPath) throw new Error('--godot is required');
  if (!projectPath) throw new Error('--project is required');
  if (!screenshotRoot) throw new Error('--screenshots is required');
  if (!outPath) throw new Error('--out is required');
  if (scripts.length === 0) throw new Error('at least one --script is required');

  return { godotPath, projectPath, timeoutMs, screenshotRoot, outPath, scripts };
}

async function runOneScript(options: RunOptions, spec: ScriptSpec): Promise<ScriptRunSummary> {
  const screenshotDir = path.join(options.screenshotRoot, spec.name);
  fs.mkdirSync(screenshotDir, { recursive: true });
  const resultPath = path.join(screenshotDir, 'result.json');

  const proc = launchGodotOffscreen({
    godotPath: options.godotPath,
    projectPath: options.projectPath,
    actionListPath: spec.actionsPath,
    screenshotDir,
    resultPath,
  });

  const { cause } = await runGodotScript(proc, options.timeoutMs);

  let checkpoints: CheckpointCapture[] = [];
  if (fs.existsSync(resultPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(resultPath, 'utf-8'));
      checkpoints = (parsed.checkpoints ?? []).map((c: any) => ({
        label: c.label,
        screenshot: c.screenshot,
        timestampMs: c.timestamp_ms,
      }));
    } catch {
      // Partial/corrupt write from a mid-checkpoint crash — the crash/hang
      // finding still gets reported downstream even with zero checkpoints.
    }
  }

  return { scriptName: spec.name, cause, timeoutMs: options.timeoutMs, checkpoints };
}

export async function runPlaytest(options: RunOptions): Promise<RunSummary> {
  const runs: ScriptRunSummary[] = [];
  for (const spec of options.scripts) {
    runs.push(await runOneScript(options, spec));
  }
  return { timestamp: new Date().toISOString(), runs };
}

if (import.meta.main) {
  const options = parseArgs(process.argv.slice(2));
  runPlaytest(options).then((summary) => {
    fs.writeFileSync(options.outPath, JSON.stringify(summary, null, 2));
    console.log(`Wrote run summary (${summary.runs.length} script(s)) -> ${options.outPath}`);
  }).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

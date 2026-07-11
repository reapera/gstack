/**
 * Off-screen Godot launch + timeout + exit classification.
 *
 * Godot's `--headless` flag disables rendering entirely (no GPU output), so
 * screenshot capture is impossible in true headless mode — the same
 * constraint `browse/src/browser-manager.ts:368` documents for Chromium.
 * We launch Godot normally but positioned off-screen instead.
 *
 * Exit classification is a structural port of `resolveDisconnectCause`
 * (`browse/src/browser-manager.ts:93-105`): wait up to 1s after the process
 * goes away, then read exitCode/signalCode. `hang` is a new third state not
 * present in the browser-manager original — a playtest script has a finite
 * action list, so a process still running once the timeout elapses means the
 * game is stuck, not that the user is still interacting with it.
 */

import { spawn, type ChildProcess } from 'child_process';
import { safeKill } from '../../browse/src/error-handling';

export type ExitCause = 'clean' | 'crash' | 'hang';

export interface GodotRunResult {
  cause: ExitCause;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
}

/**
 * Wait (capped at 1s) for a process that's already going away to report its
 * exit code, then classify: exitCode === 0 && no signal → 'clean', anything
 * else → 'crash'. Direct port of resolveDisconnectCause's core logic against
 * a Godot ChildProcess instead of a Playwright Browser.
 */
export async function classifyGodotExit(proc: ChildProcess): Promise<'clean' | 'crash'> {
  if (proc.exitCode === null && proc.signalCode === null) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  return proc.exitCode === 0 && proc.signalCode == null ? 'clean' : 'crash';
}

/**
 * Race a running Godot process against a per-script timeout. If the process
 * exits first, classify clean/crash. If the timeout elapses first, kill the
 * process and classify as 'hang' — a finding, not a skill error (per spec
 * Acceptance Criterion 4).
 */
export async function runGodotScript(proc: ChildProcess, timeoutMs: number): Promise<GodotRunResult> {
  const exitedBeforeTimeout = await new Promise<boolean>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs);
    proc.once('exit', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(true);
    });
  });

  if (!exitedBeforeTimeout) {
    if (proc.pid != null) safeKill(proc.pid, 'SIGKILL');
    // Give the OS a moment to land the exit event so exitCode/signalCode
    // are populated for the report, but don't reclassify past 'hang' —
    // the script already blew its timeout budget regardless of how the
    // kill itself resolves.
    await classifyGodotExit(proc);
    return { cause: 'hang', exitCode: proc.exitCode, signalCode: proc.signalCode };
  }

  const cause = await classifyGodotExit(proc);
  return { cause, exitCode: proc.exitCode, signalCode: proc.signalCode };
}

export interface GodotLaunchOptions {
  godotPath: string;
  projectPath: string;
  actionListPath: string;
  scene?: string;
  extraArgs?: string[];
  screenshotDir?: string;
  resultPath?: string;
}

/**
 * Build the CLI args for an off-screen (not headless) Godot launch. The
 * large negative --position pushes the window past any real display so it
 * never steals focus, while still rendering to a real GPU surface so
 * get_viewport().get_texture() screenshots work — headless mode would make
 * every checkpoint screenshot come back blank.
 */
export function buildGodotLaunchArgs(options: GodotLaunchOptions): string[] {
  const args = ['--path', options.projectPath, '--position', '-3000,-3000'];
  if (options.scene) args.push(options.scene);
  args.push(...(options.extraArgs ?? []));
  args.push('--', '--playtest-actions', options.actionListPath);
  return args;
}

export function launchGodotOffscreen(options: GodotLaunchOptions): ChildProcess {
  const args = buildGodotLaunchArgs(options);
  const env = { ...process.env, GSTACK_PLAYTEST_ACTIONS: options.actionListPath };
  if (options.screenshotDir) env.GSTACK_PLAYTEST_SCREENSHOT_DIR = options.screenshotDir;
  if (options.resultPath) env.GSTACK_PLAYTEST_RESULT = options.resultPath;
  return spawn(options.godotPath, args, { stdio: 'ignore', env });
}

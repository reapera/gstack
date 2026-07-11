import { describe, test, expect } from 'bun:test';
import { spawn } from 'child_process';
import * as path from 'path';
import { classifyGodotExit, runGodotScript, buildGodotLaunchArgs } from '../src/launch';

const FIXTURES = path.join(import.meta.dir, 'fixtures');

describe('exit classification (ported from resolveDisconnectCause)', () => {
  test('classifies a clean exit (code 0, no signal) as clean', async () => {
    const proc = spawn(process.execPath, [path.join(FIXTURES, 'exit-clean.js')]);
    const result = await runGodotScript(proc, 5000);
    expect(result.cause).toBe('clean');
    expect(result.exitCode).toBe(0);
    expect(result.signalCode).toBeNull();
  });

  test('classifies a non-zero exit code as crash', async () => {
    const proc = spawn(process.execPath, [path.join(FIXTURES, 'exit-crash.js')]);
    const result = await runGodotScript(proc, 5000);
    expect(result.cause).toBe('crash');
    expect(result.exitCode).toBe(7);
  });

  test('classifies a signal-killed process as crash', async () => {
    const proc = spawn(process.execPath, [path.join(FIXTURES, 'hang.js')]);
    // Give the process a moment to actually start before signaling it.
    await new Promise(resolve => setTimeout(resolve, 100));
    proc.kill('SIGTERM');
    const cause = await classifyGodotExit(proc);
    expect(cause).toBe('crash');
  });

  test('classifies a process still running past its timeout as hang, and kills it', async () => {
    const proc = spawn(process.execPath, [path.join(FIXTURES, 'hang.js')]);
    const result = await runGodotScript(proc, 200);
    expect(result.cause).toBe('hang');
    expect(proc.killed || proc.exitCode !== null || proc.signalCode !== null).toBe(true);
  });
});

describe('buildGodotLaunchArgs', () => {
  test('launches off-screen (not --headless) so screenshots still render', () => {
    const args = buildGodotLaunchArgs({
      godotPath: 'godot',
      projectPath: '/game',
      actionListPath: '/tmp/actions.json',
    });
    expect(args).not.toContain('--headless');
    expect(args).toContain('--position');
    expect(args).toContain('-3000,-3000');
    expect(args).toContain('--playtest-actions');
    expect(args).toContain('/tmp/actions.json');
  });
});

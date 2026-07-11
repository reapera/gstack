import { describe, test, expect } from 'bun:test';
import { compilePlaythroughScript, parseDuration } from '../src/compile-script';

describe('compilePlaythroughScript', () => {
  test('parses move/press/wait/hold/checkpoint into the correct action types', () => {
    const source = [
      'move right 2s',
      'jump',
      'hold attack 1s',
      'press interact',
      'wait 500ms',
      'checkpoint: entered boss room',
    ].join('\n');

    const compiled = compilePlaythroughScript(source, 'happy-path');

    expect(compiled.name).toBe('happy-path');
    expect(compiled.actions).toEqual([
      { type: 'hold', action: 'ui_right', duration_ms: 2000 },
      { type: 'press', action: 'jump' },
      { type: 'hold', action: 'attack', duration_ms: 1000 },
      { type: 'press', action: 'interact' },
      { type: 'wait', duration_ms: 500 },
      { type: 'checkpoint', label: 'entered boss room' },
    ]);
  });

  test('parses seconds and milliseconds durations correctly', () => {
    expect(parseDuration('2s')).toBe(2000);
    expect(parseDuration('1.5s')).toBe(1500);
    expect(parseDuration('500ms')).toBe(500);
    expect(parseDuration('50ms')).toBe(50);
  });

  test('ignores blank lines and # comments', () => {
    const source = [
      '# this is the happy path',
      '',
      'jump  # jump over the gap',
      '   ',
      'wait 1s',
    ].join('\n');

    const compiled = compilePlaythroughScript(source, 'commented');

    expect(compiled.actions).toEqual([
      { type: 'press', action: 'jump' },
      { type: 'wait', duration_ms: 1000 },
    ]);
  });

  test('resolves bare aliases (jump, interact, attack, crouch) to press actions', () => {
    const compiled = compilePlaythroughScript('jump\ninteract\nattack\ncrouch', 'aliases');
    expect(compiled.actions).toEqual([
      { type: 'press', action: 'jump' },
      { type: 'press', action: 'interact' },
      { type: 'press', action: 'attack' },
      { type: 'press', action: 'crouch' },
    ]);
  });

  test('passes unknown bare single-word actions through unchanged', () => {
    const compiled = compilePlaythroughScript('dash', 'custom-action');
    expect(compiled.actions).toEqual([{ type: 'press', action: 'dash' }]);
  });

  test('throws on an unknown move direction', () => {
    expect(() => compilePlaythroughScript('move sideways 1s', 'bad')).toThrow(/unknown direction/i);
  });

  test('throws on a malformed duration', () => {
    expect(() => compilePlaythroughScript('wait five-seconds', 'bad')).toThrow(/invalid duration/i);
    expect(() => compilePlaythroughScript('wait', 'bad')).toThrow(/requires exactly one duration/i);
  });
});

import { describe, expect, it } from 'vitest';
import { questionKeyCommand } from './keys.ts';
import type { KeyInput } from './keys.ts';

function key(k: string, extra: Partial<KeyInput> = {}): KeyInput {
  return {
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    editable: false,
    ...extra,
  };
}

describe('questionKeyCommand', () => {
  it.each([
    ['1', 0],
    ['2', 1],
    ['3', 2],
    ['4', 3],
  ])('%s answers with option %d', (k, index) => {
    expect(questionKeyCommand(key(k), 4)).toStrictEqual({ type: 'choose', index });
  });

  it('ignores numbers beyond the available options', () => {
    expect(questionKeyCommand(key('3'), 2)).toBeNull();
    expect(questionKeyCommand(key('5'), 4)).toBeNull();
    expect(questionKeyCommand(key('0'), 4)).toBeNull();
  });

  it('maps Enter to confirming the selected option', () => {
    expect(questionKeyCommand(key('Enter'), 3)).toStrictEqual({ type: 'confirm' });
  });

  it('maps left/right to moving between cards', () => {
    expect(questionKeyCommand(key('ArrowRight'), 3)).toStrictEqual({ type: 'go', direction: 1 });
    expect(questionKeyCommand(key('ArrowLeft'), 3)).toStrictEqual({ type: 'go', direction: -1 });
  });

  it('maps up/down to moving the selection', () => {
    expect(questionKeyCommand(key('ArrowDown'), 3)).toStrictEqual({ type: 'select', delta: 1 });
    expect(questionKeyCommand(key('ArrowUp'), 3)).toStrictEqual({ type: 'select', delta: -1 });
  });

  it('maps S to skip, with or without shift', () => {
    expect(questionKeyCommand(key('s'), 3)).toStrictEqual({ type: 'skip' });
    expect(questionKeyCommand(key('S', { shiftKey: true }), 3)).toStrictEqual({ type: 'skip' });
  });

  it('stays out of the way of typing', () => {
    expect(questionKeyCommand(key('1', { editable: true }), 4)).toBeNull();
    expect(questionKeyCommand(key('s', { editable: true }), 4)).toBeNull();
  });

  it('stays out of the way of browser shortcuts', () => {
    expect(questionKeyCommand(key('1', { metaKey: true }), 4)).toBeNull();
    expect(questionKeyCommand(key('ArrowLeft', { altKey: true }), 4)).toBeNull();
    expect(questionKeyCommand(key('r', { ctrlKey: true }), 4)).toBeNull();
  });

  it('ignores everything else', () => {
    expect(questionKeyCommand(key('x'), 4)).toBeNull();
    expect(questionKeyCommand(key('Tab'), 4)).toBeNull();
    expect(questionKeyCommand(key(' '), 4)).toBeNull();
  });
});

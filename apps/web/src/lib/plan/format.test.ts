import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import { formatBps, parsePercent, progressFill, savingsSentence } from './format.ts';

describe('formatBps / parsePercent', () => {
  it.each([
    [2000, '20%'],
    [2550, '25.5%'],
    [1234, '12.34%'],
    [5, '0.05%'],
    [10_000, '100%'],
  ])('%d bps is %s', (bps, text) => {
    expect(formatBps(bps)).toBe(text);
  });

  it.each([
    ['20', 2000],
    ['25.5', 2550],
    ['12.34%', 1234],
    [' 7 ', 700],
  ])('reads %j as %d bps', (text, bps) => {
    expect(parsePercent(text)).toBe(bps);
  });

  it.each(['', 'abc', '101', '12.345', '-5', '1e2'])('refuses %j', (text) => {
    expect(parsePercent(text)).toBeNull();
  });

  it('round-trips every basis point from 0 to 100%', () => {
    assert(
      property(integer({ min: 0, max: 10_000 }), (bps) => {
        expect(parsePercent(formatBps(bps))).toBe(bps);
      }),
    );
  });
});

describe('savingsSentence', () => {
  const names = new Map([
    ['a', 'ComBank Everyday'],
    ['b', 'Sampath Savings'],
  ]);

  it('describes a percent plan', () => {
    expect(
      savingsSentence({ mode: 'percent', value: 2000, fromAccountId: 'a', toAccountId: 'b' }, names),
    ).toBe('20% of each payday, from ComBank Everyday to Sampath Savings.');
  });

  it('describes a fixed plan', () => {
    expect(
      savingsSentence({ mode: 'fixed', value: 5_000_000, fromAccountId: 'a', toAccountId: 'b' }, names),
    ).toBe('Rs 50,000.00 each payday, from ComBank Everyday to Sampath Savings.');
  });

  it('asks for accounts when they are missing', () => {
    expect(
      savingsSentence({ mode: 'fixed', value: 100, fromAccountId: null, toAccountId: 'b' }, names),
    ).toMatch(/once you choose the accounts/u);
  });

  it('says when nothing moves', () => {
    expect(savingsSentence({ mode: 'none', value: 0, fromAccountId: null, toAccountId: null }, names)).toBe(
      'No savings are moved automatically on payday.',
    );
  });
});

describe('progressFill', () => {
  it('clamps to 0-100', () => {
    expect(progressFill(2748)).toBe(27);
    expect(progressFill(15_000)).toBe(100);
    expect(progressFill(-5)).toBe(0);
  });
});

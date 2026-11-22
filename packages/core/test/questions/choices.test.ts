/** Who a payee text names (D-025: a shared surname is never enough). */
import { describe, expect, it } from 'vitest';
import { fullNameMatches } from '../../src/questions/index.ts';

describe('fullNameMatches', () => {
  it.each([
    ['Kamal Silva', 'K SILVA', true],
    ['Kamal Silva', 'KAMAL SILVA', true],
    ['Kamal Silva', 'CEFT MR K. SILVA 0012345', true],
    ['Kamal Silva', 'SILVA K', true],
    ['Kamal Silva', 'R SILVA', false],
    ['Kamal Silva', 'SILVA MASON', false],
    ['Kamal Silva', 'R SILVA MASON', false],
    ['Kamal Silva', 'KAMALA SILVA', false],
    ['Kamal Silva', 'KAMAL S', false],
    ['Kamal Silva', 'K SILVAS', false],
    ['Ama Kumari Perera', 'A K PERERA', true],
    ['Ama Kumari Perera', 'AMA K PERERA', true],
    ['Ama Kumari Perera', 'A PERERA', false],
    ['Kamal Kumara Silva', 'K SILVA', false],
    ['Kamal Kumara Silva', 'K KUMARA SILVA', true],
    ['Ama', 'TRANSFER AMA', true],
    ['Ama', 'A PERERA', false],
    ['Thilinā Perera', 'THILINA PERERA', true],
  ] as const)('%s ~ %j -> %s', (name, text, expected) => {
    expect(fullNameMatches(name, text)).toBe(expected);
  });

  it('matches nothing without a text', () => {
    expect(fullNameMatches('Kamal Silva', null)).toBe(false);
  });
});

/**
 * The vectors that pin `normalizeSender` (sender.ts, D-132): each input as a phone, the Shortcut or
 * a person may write a sender, the one form Nett compares and stores, and why. Hand-written, so the
 * unit test checks the function against them, never against itself. `scripts/export-sender-vectors.ts`
 * writes them to `packages/core/fixtures/sender-vectors.json` for the iPhone app and the Shortcut.
 * Numbers are synthetic.
 */
export interface SenderVector {
  input: string;
  output: string;
  why: string;
}

export const SENDER_VECTORS: readonly SenderVector[] = [
  { input: 'COMBANK', output: 'COMBANK', why: 'a plug-in bank’s id is unchanged' },
  { input: ' combank ', output: 'COMBANK', why: 'trimmed and upper-cased, as plug-in matching always was' },
  { input: 'SampathTxn', output: 'SAMPATHTXN', why: 'upper-cased' },
  { input: 'SAMPLE BNK', output: 'SAMPLEBNK', why: 'spaces dropped' },
  { input: 'SAMPLE-BNK', output: 'SAMPLEBNK', why: 'dashes dropped' },
  { input: 'SAMPLE.BNK', output: 'SAMPLEBNK', why: 'dots dropped' },
  { input: 'SAMPLE_BNK', output: 'SAMPLE_BNK', why: 'an underscore is part of the id' },
  { input: '0771234567', output: '+94771234567', why: 'a Sri Lankan number, written locally' },
  { input: '+94 77 123 4567', output: '+94771234567', why: 'a Sri Lankan number as the phone shows it' },
  { input: '94771234567', output: '+94771234567', why: 'a Sri Lankan number without its plus' },
  { input: '+94771234567', output: '+94771234567', why: 'already in its one form' },
  { input: '077-123-4567', output: '+94771234567', why: 'dashes dropped, then the number' },
  { input: '(077) 123 4567', output: '+94771234567', why: 'brackets are phone punctuation too' },
  { input: '+94 (0)77 123 4567', output: '+94771234567', why: 'the trunk 0 after +94 is dropped' },
  { input: '0094 77 123 4567', output: '+94771234567', why: '00 is the international prefix' },
  { input: '+94 77 123 4567', output: '+94771234567', why: 'no-break spaces are spaces' },
  { input: '077–123–4567', output: '+94771234567', why: 'an en dash is a dash' },
  { input: '8822', output: '8822', why: 'a short code stays as it is' },
  { input: '+447700900123', output: '+447700900123', why: 'another country’s number stays as it is' },
  {
    input: '771234567',
    output: '771234567',
    why: 'nine digits without a prefix are not sure to be Sri Lankan',
  },
  { input: '077123456', output: '077123456', why: 'too short to be a Sri Lankan number' },
  { input: '', output: '', why: 'no sender: the unknown sender' },
  { input: '   ', output: '', why: 'only spaces: the unknown sender' },
  { input: ' - . ', output: '', why: 'only punctuation: the unknown sender' },
];

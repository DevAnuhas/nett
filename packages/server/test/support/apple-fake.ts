/**
 * A Sign in with Apple double for tests (no test ever reaches Apple or holds a real key). Build one
 * per test: it answers from what the test set, records every call, and refuses what the real
 * adapter refuses (a client id Nett does not have, a token it could never have kept), so a test
 * cannot pass with input production would never send.
 */
import { AppleError, isNettAppleClientId } from '../../src/auth/apple.ts';
import type { AppleCodeExchange, AppleSignInPort } from '../../src/auth/apple.ts';
import { isSealableToken } from '../../src/auth/apple-seal.ts';

type RevokeAnswer = 'revoked' | 'gone' | AppleError;
type ExchangeAnswer = AppleCodeExchange | AppleError;

export interface AppleCall {
  clientId: string;
  token: string;
}

export interface FakeApple extends AppleSignInPort {
  /** Every refresh token asked to be revoked, with its client id, in order. */
  readonly revokes: AppleCall[];
  /** Every code exchanged, with its client id, in order. */
  readonly exchanges: AppleCall[];
  /** What revoking `refreshToken` answers from now on (default: 'revoked'). */
  answerRevoke: (refreshToken: string, answer: RevokeAnswer) => void;
  /** What exchanging `code` answers from now on (default: AppleError invalid_grant). */
  answerExchange: (code: string, answer: ExchangeAnswer) => void;
}

function checked(clientId: string, token: string): AppleCall {
  if (!isNettAppleClientId(clientId)) throw new RangeError('apple: not a client id Nett signs in with');
  if (!isSealableToken(token)) throw new RangeError('apple: the token is not one');
  return { clientId, token };
}

export function fakeApple(): FakeApple {
  const revokes: AppleCall[] = [];
  const exchanges: AppleCall[] = [];
  const revokeAnswers = new Map<string, RevokeAnswer>();
  const exchangeAnswers = new Map<string, ExchangeAnswer>();
  return {
    revokes,
    exchanges,
    answerRevoke(refreshToken, answer) {
      revokeAnswers.set(refreshToken, answer);
    },
    answerExchange(code, answer) {
      exchangeAnswers.set(code, answer);
    },
    async exchangeCode(input) {
      exchanges.push(checked(input.clientId, input.code));
      const answer =
        exchangeAnswers.get(input.code) ??
        new AppleError('rejected', { status: 400, appleError: 'invalid_grant' });
      if (answer instanceof AppleError) throw answer;
      return answer;
    },
    async revokeRefreshToken(input) {
      revokes.push(checked(input.clientId, input.refreshToken));
      const answer = revokeAnswers.get(input.refreshToken) ?? 'revoked';
      if (answer instanceof AppleError) throw answer;
      return answer;
    },
  };
}

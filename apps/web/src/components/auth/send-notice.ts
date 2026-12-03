/** The words for refused sends and codes, with times in the reader's own time zone. */
import type { CodeCheckState } from '@/lib/actions/auth';
import { secondsUntil } from '@/lib/auth/limits';
import { codeRejectedMessage, sendLimitMessage, verifyLimitMessage } from '@/lib/auth/messages';
import type { SendLimit } from '@/lib/auth/messages';
import type { NoticeText } from './live-notice';

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function clockTime(instant: Date): string {
  return CLOCK.format(instant);
}

/** A refused send. `codes`: whether the email carries a code (D-046). */
export function sendNotice(limit: SendLimit, now: number, codes: boolean): NoticeText {
  const at = new Date(now);
  return {
    text: sendLimitMessage(limit, at, clockTime, codes),
    final: limit.kind === 'hourly' || secondsUntil(new Date(limit.retryAt), at) === 0,
  };
}

/** A refused code, or null while nothing was refused. */
export function checkNotice(check: CodeCheckState, sentAt: string | null, now: number): NoticeText | null {
  const at = new Date(now);
  switch (check.status) {
    case 'rejected': {
      return { text: codeRejectedMessage(sentAt === null ? null : new Date(sentAt), at), final: true };
    }
    case 'limited': {
      const retryAt = new Date(check.retryAt);
      return { text: verifyLimitMessage(retryAt, at), final: secondsUntil(retryAt, at) === 0 };
    }
    case 'error': {
      return { text: check.message, final: true };
    }
    case 'idle': {
      return null;
    }
    default: {
      return null;
    }
  }
}

import type { ReactElement } from 'react';
import { SubmitButton } from '@/components/ui/submit-button';
import { NEWS_CONFIRM_URL, NEWS_FIELDS } from '@/lib/news/contract';

/**
 * The button that confirms a subscription: a form post of the email's token to the `news` function,
 * which checks it and sends the reader on to "confirmed" or "link expired". Opening the page
 * confirms nothing, so a mail scanner that follows the link does not subscribe anyone.
 */
export function ConfirmForm({ token }: { token: string }): ReactElement {
  return (
    <form method="post" action={NEWS_CONFIRM_URL}>
      <input type="hidden" name={NEWS_FIELDS.token} value={token} />
      <SubmitButton variant="primary">Confirm my subscription</SubmitButton>
    </form>
  );
}

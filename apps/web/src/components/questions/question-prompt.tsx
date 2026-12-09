import { Chip } from '@/components/nett/chip';
import { MoneyProse } from '@/components/nett/money-prose';

interface QuestionPromptProps {
  headingId: string;
  /** "Sampath took Rs 5,030.00 at an ATM on 26 Nov. Is Rs 30.00 of it a fee?" */
  prompt: string;
  detail: string | null;
  /** A short flag over the prompt ("Needs a look"), or none. */
  flag: string | null;
}

/**
 * A question's heading: its flag, the prompt (focus can be sent here: tabIndex -1, never in the tab
 * order) and its detail. Amounts in them stay whole on one line; the text is unchanged.
 */
export function QuestionPrompt({ headingId, prompt, detail, flag }: QuestionPromptProps) {
  return (
    <header className="flex flex-col gap-1.5">
      {flag === null ? null : (
        <Chip kind="attention" className="self-start">
          {flag}
        </Chip>
      )}
      <h3
        id={headingId}
        tabIndex={-1}
        className="text-lg font-semibold tracking-tight text-pretty outline-none"
      >
        <MoneyProse text={prompt} />
      </h3>
      {detail === null ? null : (
        <p className="text-sm text-muted-foreground">
          <MoneyProse text={detail} />
        </p>
      )}
    </header>
  );
}

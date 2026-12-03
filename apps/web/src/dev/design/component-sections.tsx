import { AmountSection } from './amount-section';
import { ButtonSection } from './button-section';
import { ConfirmSection } from './confirm-section';
import { FeedbackSection } from './feedback-section';
import { FormSection } from './form-section';
import { ListSection } from './list-section';
import { OptionSection } from './option-section';
import { OverlaySection } from './overlay-section';

/**
 * Components in every state. `?sheet=1` opens the sheet for screenshots; `?toast=0` skips the
 * toast shown on load, so it covers nothing a screenshot of a confirmation needs.
 */
export async function ComponentSections({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { sheet, toast } = await searchParams;
  return (
    <>
      <AmountSection />
      <ButtonSection />
      <FormSection />
      <OptionSection />
      <ListSection />
      <FeedbackSection />
      <OverlaySection sheetOpen={sheet === '1'} toastOnLoad={toast !== '0'} />
      <ConfirmSection />
    </>
  );
}

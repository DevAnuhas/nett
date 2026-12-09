/** The id the hero's section is labelled by. */
export const SAFE_TO_SPEND_HEADING_ID = 'safe-to-spend';

/**
 * Home's page heading over the Safe to spend figure. A heading is ink, sentence case, normal
 * tracking and a real weight (the owner's look rule), never small grey.
 */
export function SafeToSpendHeading() {
  return (
    <h1 id={SAFE_TO_SPEND_HEADING_ID} className="text-base font-medium text-foreground">
      Safe to spend today
    </h1>
  );
}

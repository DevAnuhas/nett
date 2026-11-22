import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

const OUT = { minor: -245_000, currency: 'LKR' };
const IN = { minor: 25_000_000, currency: 'LKR' };
const BALANCE = { minor: 4_218_050, currency: 'LKR' };
const FX = { minor: 350, currency: 'USD' };
const DIFF = { minor: 125_000, currency: 'LKR' };
const ZERO = { minor: 0, currency: 'LKR' };

export function AmountSection() {
  return (
    <DesignSection
      id="amounts"
      title="Amounts and chips"
      note="Ink is final, pencil is provisional. An estimate is muted with a dotted underline until a statement row confirms it. The = mark means verified to the cent; ≈ means estimated."
    >
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <Specimen label="Money out: ink, true minus">
          <Amount size="lg" value={OUT} sign="always" />
        </Specimen>
        <Specimen label="Money in: + and green">
          <Amount size="lg" value={IN} sign="always" />
        </Specimen>
        <Specimen label="Estimated (from an SMS)">
          <Amount size="lg" value={OUT} sign="always" estimated />
        </Specimen>
        <Specimen label="Void (never happened)">
          <Amount size="lg" value={OUT} sign="always" voided />
        </Specimen>
        <Specimen label="Balance">
          <Amount size="xl" value={BALANCE} />
        </Specimen>
        <Specimen label="Foreign currency as stated">
          <Amount size="lg" value={FX} />
        </Specimen>
        <Specimen label="Difference to look at">
          <Amount size="lg" value={DIFF} tone="attention" />
        </Specimen>
        <Specimen label="Zero is never signed">
          <Amount size="lg" value={ZERO} sign="always" />
        </Specimen>
      </div>
      <div className="flex flex-wrap gap-6">
        <Specimen label="Verified">
          <Chip kind="verified">Verified to 30 Nov</Chip>
        </Specimen>
        <Specimen label="Estimated">
          <Chip kind="estimated">Estimated since 2 Dec</Chip>
        </Specimen>
        <Specimen label="Never reconciled">
          <Chip kind="unverified">No statement yet</Chip>
        </Specimen>
        <Specimen label="Attention">
          <Chip kind="attention">Over by Rs 1,860.00</Chip>
        </Specimen>
        <Specimen label="Neutral">
          <Chip>Rule</Chip>
        </Specimen>
      </div>
    </DesignSection>
  );
}

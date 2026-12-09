import { formatMoney } from '@nett/core/money.ts';
import type { ReactElement } from 'react';
import { LedgerGroup } from '@/components/ledger/ledger-group';
import { QuestionCard } from '@/components/ledger/question-card';
import { ACCOUNTS, ACCOUNTS_TOTAL, TIMELINE } from '@/lib/demo/ledger';
import { Feature } from './feature';
import styles from './home.module.css';

const TEXTS = [
  'An iPhone automation passes each bank alert to Nett the moment it arrives, so spending shows up within seconds. It stops on one-time codes and only sends texts that look like a bank alert.',
];

const STATEMENTS = [
  'Nett checks that every row adds up and verifies the balance to the cent. If anything is off, nothing changes and you see exactly why.',
];

const QUESTIONS = [
  'When Nett can’t tell what a payment was, it asks, with a few answers to tap. Your answer becomes a rule.',
];

/** How it works, in three steps, each beside the piece of the interface that does it. */
export function HowItWorks(): ReactElement {
  return (
    <div className={styles.steps}>
      <Feature title="Your bank texts you. Nett files it." text={TEXTS}>
        <LedgerGroup
          title={`${TIMELINE.day} · ${TIMELINE.date}`}
          note={`${formatMoney(TIMELINE.spent)} spent`}
          rows={TIMELINE.rows}
        />
      </Feature>
      <Feature title="Import a statement. Nett checks it to the cent." text={STATEMENTS} flip>
        <LedgerGroup title="Accounts" note={formatMoney(ACCOUNTS_TOTAL)} rows={ACCOUNTS} />
      </Feature>
      <Feature title="It asks once, then remembers." text={QUESTIONS}>
        <QuestionCard />
      </Feature>
    </div>
  );
}

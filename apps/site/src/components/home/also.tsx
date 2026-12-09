import type { ReactElement } from 'react';
import styles from './home.module.css';

/** Also in Nett: one line each. The last three come with the iPhone app. */
const ALSO = [
  ['Bills shared with people', 'Split a bill and see who owes whom.'],
  ['Caps and goals', 'Put a cap on a category, and save towards a goal.'],
  ['Home Screen widgets', 'Safe to spend on your iPhone’s Home Screen and Lock Screen.'],
  ['A Face ID lock', 'Lock the iPhone app behind Face ID, if you choose to.'],
  ['Statements from the share sheet', 'Send a statement file to Nett from any app on your iPhone.'],
] as const;

export function Also(): ReactElement {
  return (
    <ul className={styles.facts}>
      {ALSO.map(([name, line]) => (
        <li key={name} className={styles.fact}>
          <span>
            <span className={styles.factName}>{name}.</span> {line}
          </span>
        </li>
      ))}
    </ul>
  );
}

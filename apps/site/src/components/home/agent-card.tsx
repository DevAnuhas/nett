import type { ReactElement } from 'react';
import ledgerStyles from '@/components/ledger/ledger.module.css';
import { RowMark } from '@/components/ledger/row-mark';
import { ChevronLink } from '@/components/ui/chevron-link';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import type { DemoMark } from '@/lib/demo/ledger';
import { SCOPE_LABELS, TOOL_REFERENCE, toolByName } from '@/lib/mcp/reference';
import styles from './home.module.css';

const READ: DemoMark = { kind: 'category', color: 'teal', icon: 'read' };
const WRITE: DemoMark = { kind: 'category', color: 'violet', icon: 'write' };

/** Three of the server's tools, by name: their titles and scopes come from the generated reference. */
const SHOWN = ['get_safe_to_spend', 'list_transactions', 'add_transaction'].map((name) => toolByName(name));

/** What an agent can do with Nett: real tools from the reference, and how many there are in all. */
export function AgentCard(): ReactElement {
  return (
    <div className={uiStyles.card}>
      <ul className={ledgerStyles.rows}>
        {SHOWN.map((tool) => (
          <li key={tool.name} className={ledgerStyles.row}>
            <RowMark mark={tool.scope === 'read' ? READ : WRITE} />
            <span className={ledgerStyles.text}>
              <span className={cx(ledgerStyles.title, styles.toolName)}>{tool.name}</span>
              <span className={ledgerStyles.support}>
                {SCOPE_LABELS[tool.scope]} · {tool.title}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className={styles.cardFoot}>
        <ChevronLink href="/mcp/tools">All {TOOL_REFERENCE.tools.length} tools</ChevronLink>
      </div>
    </div>
  );
}

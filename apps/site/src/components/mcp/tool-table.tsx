import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { SCOPE_LABELS, TOOL_REFERENCE } from '@/lib/mcp/reference';
import styles from './mcp.module.css';

/**
 * Every tool the server offers, in a line each: its name, what it does, and the access it needs.
 * Built from the generated reference, so a tool added to the server appears here by itself.
 */
export function ToolTable(): ReactElement {
  return (
    <ul className={cx(uiStyles.card, styles.toolTable)}>
      {TOOL_REFERENCE.tools.map((tool) => (
        <li key={tool.name} className={styles.toolRow}>
          <a className={styles.toolRowName} href={`/mcp/tools#${tool.name}`}>
            {tool.name}
          </a>
          <span>{tool.title}</span>
          <span className={styles.toolRowAccess}>{SCOPE_LABELS[tool.scope]}</span>
        </li>
      ))}
    </ul>
  );
}

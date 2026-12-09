import { ChevronRight } from 'lucide-react';
import type { ReactElement } from 'react';
import { Chip } from '@/components/ui/chip';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { SCOPE_LABELS, behaviours, descriptionParagraphs } from '@/lib/mcp/reference';
import type { ToolReferenceEntry } from '@/lib/mcp/reference';
import styles from './mcp.module.css';

/** One tool, exactly as the server publishes it: its name, what it needs, what it does, and its input. */
export function ToolCard({ tool }: { tool: ToolReferenceEntry }): ReactElement {
  return (
    <article id={tool.name} className={cx(uiStyles.card, styles.tool)} aria-labelledby={`${tool.name}-name`}>
      <div>
        <h3 id={`${tool.name}-name`} className={styles.toolName}>
          {tool.name}
        </h3>
        <p className={styles.toolTitle}>{tool.title}</p>
      </div>
      <div className={styles.facts}>
        <Chip>{SCOPE_LABELS[tool.scope]}</Chip>
        {behaviours(tool).map((behaviour) => (
          <Chip key={behaviour}>{behaviour}</Chip>
        ))}
      </div>
      <div className={styles.description}>
        {descriptionParagraphs(tool.description).map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </div>
      <details className={styles.schema}>
        <summary>
          <ChevronRight aria-hidden="true" />
          Input schema
        </summary>
        <pre className={styles.schemaCode}>
          <code>{JSON.stringify(tool.inputSchema, null, 2)}</code>
        </pre>
      </details>
    </article>
  );
}

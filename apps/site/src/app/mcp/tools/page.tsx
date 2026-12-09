import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import styles from '@/components/mcp/mcp.module.css';
import { ToolCard } from '@/components/mcp/tool-card';
import { ToolSummary } from '@/components/mcp/tool-summary';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { TOOL_REFERENCE } from '@/lib/mcp/reference';

export const metadata: Metadata = {
  title: 'MCP tool reference',
  description: 'Every tool Nett’s MCP server offers: names, access, input schemas and behaviour.',
};

/**
 * The agent-facing reference. Everything on it comes from content/mcp-tools.json, which is
 * generated from packages/mcp and held to it by a test, so this page cannot drift from the server.
 */
export default function McpToolsPage(): ReactElement {
  return (
    <PageShell
      title="MCP tool reference"
      lead="Every tool Nett’s MCP server offers, generated from the server itself."
    >
      <ToolSummary />

      <section aria-labelledby="instructions-title" className={styles.reference}>
        <h2 id="instructions-title" className={styles.groupTitle}>
          What the server tells an assistant
        </h2>
        <pre className={cx(uiStyles.card, styles.instructions)}>{TOOL_REFERENCE.instructions}</pre>
      </section>

      <section aria-labelledby="tools-title" className={styles.reference}>
        <h2 id="tools-title" className={styles.groupTitle}>
          Tools
        </h2>
        <div className={styles.tools}>
          {TOOL_REFERENCE.tools.map((tool) => (
            <ToolCard key={tool.name} tool={tool} />
          ))}
        </div>
      </section>
    </PageShell>
  );
}

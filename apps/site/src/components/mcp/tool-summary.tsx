import type { ReactElement } from 'react';
import { Prose } from '@/components/prose/prose';
import { InlineLink } from '@/components/ui/inline-link';
import { TOOL_REFERENCE, toolCounts } from '@/lib/mcp/reference';
import { MCP_URL } from '@/lib/site';
import styles from './mcp.module.css';

/** The head of the tool reference: how many tools, where, what each access may call, and every tool by name. */
export function ToolSummary(): ReactElement {
  const counts = toolCounts();
  return (
    <div className={styles.summary}>
      <Prose>
        <p>
          {counts.all} tools at <code>{MCP_URL}</code>. Read-only access may call {counts.read} of them; read
          and write access may call them all. Amounts are integer minor units with a currency, never decimals.{' '}
          <InlineLink href="/mcp">How to connect an assistant</InlineLink>
        </p>
        <p>
          The same reference as data, for an assistant to read:{' '}
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- a JSON file from a route handler, not a page: a plain link is the right one */}
          <a href="/mcp/tools.json">
            <code>/mcp/tools.json</code>
          </a>
        </p>
      </Prose>
      <nav aria-label="Tools">
        <ul className={styles.index}>
          {TOOL_REFERENCE.tools.map((tool) => (
            <li key={tool.name}>
              <a className={styles.indexLink} href={`#${tool.name}`}>
                {tool.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

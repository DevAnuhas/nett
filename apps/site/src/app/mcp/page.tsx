import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { GuideAccess } from '@/components/mcp/guide-access';
import { GuideConnect } from '@/components/mcp/guide-connect';
import { Prose } from '@/components/prose/prose';

export const metadata: Metadata = {
  title: 'For AI agents',
  description:
    'Connect your own AI agent to your Nett ledger through MCP: the address, access, tools and how to stop it.',
};

/**
 * The human setup guide (docs/design/website.md, MCP docs). The server's address comes from one
 * constant (lib/site.ts) and the tools from the generated reference. Copy is proposed (docs/site.md).
 */
export default function McpGuidePage(): ReactElement {
  return (
    <PageShell
      title="Connect your own AI agent"
      lead="Let an agent you choose read your ledger, and act on it if you allow that, in a few minutes."
      narrow
    >
      <Prose>
        <GuideConnect />
        <GuideAccess />
      </Prose>
    </PageShell>
  );
}

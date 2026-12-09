import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { toolCounts } from '@/lib/mcp/reference';
import { ToolTable } from './tool-table';

/** For AI agents: the two kinds of access, every tool, what no agent can do, and how to see and stop one. */
export function GuideAccess(): ReactElement {
  const counts = toolCounts();
  return (
    <>
      <h2 id="scopes">Read only, or read and write</h2>
      <ul>
        <li>
          <strong>Read only.</strong> See balances, transactions and questions. Change nothing.
        </li>
        <li>
          <strong>Read and write.</strong> Also answer questions, add rules and transactions, import
          statements.
        </li>
      </ul>
      <p>A read-only agent runs in a read-only transaction, so a read can never write.</p>

      <h2 id="tools">Tools</h2>
      <p>
        {counts.all} tools: {counts.read} that read, and {counts.all - counts.read} that need read and write.{' '}
        <InlineLink href="/mcp/tools">The tool reference</InlineLink> has each one’s input and its own limits,
        in the server’s words.
      </p>
      <ToolTable />

      <h2 id="never">What an agent can never do</h2>
      <p>
        Whatever you allow: delete your account or your original statements, edit a confirmed statement row,
        change a checkpoint, switch Nett’s AI on or off, or sign in to Nett as you.
      </p>

      <h2 id="stop">See and stop</h2>
      <p>
        What an agent does appears in your Activity log, in Settings. Disconnect it at any time in Settings,
        under Agents: a revoked token or app stops working at once. An agent works while your Nett
        subscription is active, as the apps do.
      </p>

      <h2 id="trouble">If it does not connect</h2>
      <ul>
        <li>The token has expired or was revoked: make a new one in Settings, under Agents.</li>
        <li>The agent tried to change something with read-only access: give it a read and write token.</li>
        <li>The server asks you to try again shortly: wait a moment, and it will answer.</li>
      </ul>
    </>
  );
}

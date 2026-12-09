import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { APP_URL, MCP_URL } from '@/lib/site';
import { CopyAddress } from './copy-address';

/** The command the app shows when a token is made (Settings, Agents), with the token left for the reader to paste. */
const COMMAND = `claude mcp add --transport http nett ${MCP_URL} --header "Authorization: Bearer YOUR_TOKEN"`;

/** For AI agents: what this is, the address, and the two ways to connect. */
export function GuideConnect(): ReactElement {
  return (
    <>
      <h2 id="what">What this is</h2>
      <p>
        Nett has an MCP server. An agent you choose can read your ledger and, if you allow it, act on it. It
        needs a Nett account. Nett’s built-in AI is separate from this: connecting an agent does not switch it
        on, and switching it off does not disconnect an agent.
      </p>

      <h2 id="address">The address</h2>
      <CopyAddress value={MCP_URL} />

      <h2 id="token">Connect with a token</h2>
      <ol>
        <li>
          Open <InlineLink href={APP_URL}>Nett</InlineLink> and go to Settings, then Agents.
        </li>
        <li>
          Create a token. Choose what it may do, and when it stops working: never, or after 30 days, 90 days
          or a year.
        </li>
        <li>
          Give your agent the address and the token. The token starts with <code>nett_pat_</code> and is shown
          once: Nett keeps only a one-way hash of it.
        </li>
      </ol>
      <p>For example, with the token in place of YOUR_TOKEN:</p>
      <pre>
        <code>{COMMAND}</code>
      </pre>
      <p>Treat a token like a key: anyone holding it can do what you allowed it to do.</p>

      <h2 id="sign-in">Connect with sign-in</h2>
      <p>
        For agents that support it: add the address, sign in to Nett when asked, and choose what the agent may
        do on Nett’s own consent screen. Nothing is shared until you agree there.
      </p>
    </>
  );
}

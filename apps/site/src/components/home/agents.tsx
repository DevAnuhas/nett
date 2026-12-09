import type { ReactElement } from 'react';
import { AgentCard } from './agent-card';
import { Feature } from './feature';

const TEXT = [
  'Connect an agent that speaks MCP and ask about your own money. You choose read only, or read and write.',
];
const LINK = { href: '/mcp', label: 'Connect an agent' };

/** Bring your own AI agent: what it is in two sentences, beside real tools from the server. */
export function Agents(): ReactElement {
  return (
    <Feature text={TEXT} link={LINK} flip>
      <AgentCard />
    </Feature>
  );
}

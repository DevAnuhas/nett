import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { ReactElement } from 'react';

/**
 * What Nett tells people about its AI, word for word from the one approved source
 * (packages/core/src/ai-disclosure.ts), as the web app's privacy draft shows it. Nothing about AI
 * on this website is written anywhere else: new wording waits for approval there first.
 */
export function AiDisclosureCopy(): ReactElement {
  return (
    <>
      <h3 id="ai">{AI_DISCLOSURE.title}</h3>
      <p>{AI_DISCLOSURE.intro}</p>
      <p>
        <strong>{AI_DISCLOSURE.sentHeading}</strong>
      </p>
      <ul>
        {AI_DISCLOSURE.sent.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>
        <strong>{AI_DISCLOSURE.neverSentHeading}</strong>
      </p>
      <ul>
        {AI_DISCLOSURE.neverSent.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>{AI_DISCLOSURE.control}</p>
    </>
  );
}

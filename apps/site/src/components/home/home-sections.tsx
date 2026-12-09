import type { ReactElement } from 'react';
import { AiUse } from './ai-use';
import { Also } from './also';
import { Banks } from './banks';
import { Agents } from './agents';
import { HomeSection } from './home-section';
import styles from './home.module.css';
import { HowItWorks } from './how-it-works';
import { Keeps } from './keeps';
import { SafeToSpend } from './safe-to-spend';

/** Home's sections, in the order docs/design/website.md gives them. Each says only what the product does. */
export function HomeSections(): ReactElement {
  return (
    <div className={styles.sections}>
      <HomeSection id="how-it-works" title="How it works">
        <HowItWorks />
      </HomeSection>
      <HomeSection id="safe-to-spend" title="Know what is safe to spend today">
        <SafeToSpend />
      </HomeSection>
      <HomeSection id="banks" title="Your banks">
        <Banks />
      </HomeSection>
      <HomeSection id="what-nett-keeps" title="What Nett keeps, and what it doesn’t">
        <Keeps />
      </HomeSection>
      <HomeSection id="ai" title="Where Nett uses AI">
        <AiUse />
      </HomeSection>
      <HomeSection id="also" title="Also in Nett">
        <Also />
      </HomeSection>
      <HomeSection id="agents" title="Bring your own AI agent">
        <Agents />
      </HomeSection>
    </div>
  );
}

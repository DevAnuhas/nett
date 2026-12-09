import type { ReactElement } from 'react';
import { Closing } from '@/components/home/closing';
import { Hero } from '@/components/home/hero';
import { HomeSections } from '@/components/home/home-sections';
import layoutStyles from '@/components/layout/layout.module.css';
import { Sheet } from '@/components/layout/sheet';

/** Home: the hero on the slab, then the page's sections on the sheet (docs/design/website.md). Copy is proposed. */
export default function HomePage(): ReactElement {
  return (
    <main id="main" className={layoutStyles.main}>
      <Hero />
      <Sheet>
        <div className="container">
          <HomeSections />
          <Closing />
        </div>
      </Sheet>
    </main>
  );
}

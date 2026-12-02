import { ColourSection } from './colour-section';
import { ShapeSection } from './shape-section';
import { TypeSection } from './type-section';

/** Tokens: colour, type, space, shape, depth, motion. */
export function FoundationSections() {
  return (
    <>
      <ColourSection />
      <TypeSection />
      <ShapeSection />
    </>
  );
}

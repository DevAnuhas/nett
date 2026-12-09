import { ArrowDownToLine, Banknote, Car, PencilLine, ShoppingBasket, Utensils } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { CategoryMark } from '@/components/ui/category-mark';
import { LogoMark } from '@/components/ui/logo-mark';
import { PlateMark } from '@/components/ui/plate-mark';
import type { DemoIcon, DemoMark } from '@/lib/demo/ledger';

const ICONS: Readonly<Record<DemoIcon, LucideIcon>> = {
  groceries: ShoppingBasket,
  eatingOut: Utensils,
  transport: Car,
  cash: Banknote,
  read: ArrowDownToLine,
  write: PencilLine,
};

/**
 * One shape everywhere, the tile: a logo, letters or a glyph on the white plate, or a category's
 * glyph on its colour (docs/design/components.md, Marks).
 */
export function RowMark({ mark }: { mark: DemoMark }): ReactElement {
  if (mark.kind === 'logo') return <LogoMark file={mark.file} />;
  if (mark.kind === 'letters') return <PlateMark letters={mark.letters} />;
  if (mark.kind === 'glyph') return <PlateMark icon={ICONS[mark.icon]} />;
  return <CategoryMark color={mark.color} icon={ICONS[mark.icon]} />;
}

import Image from 'next/image';
import type { LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { INSTITUTION_TILE, monogramLetterSize } from '@nett/core/institution-tile.ts';
import type { TileMark } from '@nett/core/institution-tile.ts';
import { logoSrc } from '@/lib/institutions/files';

/** What a tile draws: an institution's logo or monogram, or a place's glyph (the cash note). */
export type TileContent = TileMark | { kind: 'glyph'; icon: LucideIcon };

const SIDE = INSTITUTION_TILE.size.webPx;
const { colors } = INSTITUTION_TILE;

/** A share of the tile in CSS px, to the hundredth. */
function px(share: number): string {
  return `${Math.round(share * SIDE * 100) / 100}px`;
}

/**
 * The plate, hairline, size and corners every tile shares (core's INSTITUTION_TILE, D-130). Inline
 * and fixed, never theme tokens: the tile is the same in light and dark, as on the iPhone.
 */
const PLATE: CSSProperties = {
  width: px(1),
  height: px(1),
  borderRadius: px(INSTITUTION_TILE.cornerRadius),
  borderWidth: '1px',
  borderStyle: 'solid',
  borderColor: colors.hairline,
  backgroundColor: colors.plate,
  color: colors.ink,
};
const LOGO_PLATE: CSSProperties = { ...PLATE, padding: px(INSTITUTION_TILE.logo.inset) };
/** The logo's box inside the margin, in whole px (next/image's intrinsic size). */
const LOGO_PX = Math.round((1 - 2 * INSTITUTION_TILE.logo.inset) * SIDE);
const GLYPH_PX = INSTITUTION_TILE.glyph.size * SIDE;

/** One style per letter size (two today), built once: letters on one line, never wrapped. */
const LETTER_PLATES = new Map<number, CSSProperties>();
function letterPlate(text: string): CSSProperties {
  const share = monogramLetterSize(text);
  const known = LETTER_PLATES.get(share);
  if (known !== undefined) return known;
  const style: CSSProperties = {
    ...PLATE,
    fontSize: px(share),
    lineHeight: 1,
    whiteSpace: 'nowrap',
    paddingInline: px(INSTITUTION_TILE.monogram.inset),
  };
  LETTER_PLATES.set(share, style);
  return style;
}

const TILE = 'inline-grid shrink-0 place-items-center overflow-hidden';

/**
 * A mark on the one tile (D-130): a logo, a monogram or a glyph, all on the same white plate with
 * the same hairline and ink, in both themes. Decorative: the name always sits beside it. Logos
 * load through <img> only, never inline.
 */
export function MarkTile({ mark }: { mark: TileContent }) {
  if (mark.kind === 'logo') {
    return (
      <span aria-hidden="true" className={TILE} style={LOGO_PLATE}>
        <Image
          src={logoSrc(mark.file)}
          alt=""
          width={LOGO_PX}
          height={LOGO_PX}
          unoptimized
          className="size-full object-contain"
        />
      </span>
    );
  }
  if (mark.kind === 'monogram') {
    return (
      <span aria-hidden="true" className={`${TILE} font-semibold`} style={letterPlate(mark.text)}>
        {mark.text}
      </span>
    );
  }
  const Icon = mark.icon;
  return (
    <span aria-hidden="true" className={TILE} style={PLATE}>
      <Icon size={GLYPH_PX} />
    </span>
  );
}

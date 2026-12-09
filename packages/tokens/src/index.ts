/**
 * Nett's design tokens: the values of docs/design/tokens.md as typed data, for every app. Pure and
 * runtime-agnostic. The contract is the document; a value changes there first.
 */
export { CATEGORY_COLORS, COLOR_ROLES, ON_CATEGORY, SLAB, THEMES, color } from './colors.ts';
export type { CategoryColor, ColorRole, Theme, ThemedColor, TranslucentColor } from './colors.ts';
export { contrastRatio, mix, rgbChannels } from './contrast.ts';
export { cssName, rgba, staticDeclarations, themeDeclarations, tokensCss } from './css.ts';
export type { Declaration } from './css.ts';
export { MOTION } from './motion.ts';
export type { Motion, MotionName } from './motion.ts';
export { MARK_GEOMETRY, MARK_TILE, RADII, SPACING } from './shape.ts';
export { FONT_FAMILIES, HERO_FIGURE_PARTS, OUTFIT_WEIGHTS, TYPE_ROLES, heroFigureRole } from './type.ts';
export type { FontFamily, TypeRole, TypeRoleName } from './type.ts';

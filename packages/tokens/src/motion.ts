/**
 * Nett's motion, from docs/design/tokens.md: small and frequent. Durations are milliseconds. Under
 * Reduce Motion every one of these is instant and the glow does not move.
 *
 * Not here: the sheet rising over the slab, which is the system's own spring.
 */

export interface Motion {
  readonly duration: number;
  /** A CSS easing keyword, where tokens.md names one. */
  readonly easing?: 'ease-out';
  /** How many times it plays. */
  readonly iterations?: number;
}

export const MOTION = {
  /** Tap feedback, with a light haptic on iPhone. */
  tap: { duration: 120 },
  /** The hero figure rolls to a value. */
  heroRoll: { duration: 400, easing: 'ease-out' },
  /** The glow breathes when a balance verifies: once, then still. */
  glowBreathe: { duration: 900, iterations: 1 },
  /** The progress bar fills a step. */
  progressFill: { duration: 320, easing: 'ease-out' },
  /** The gap between one sign-in button arriving and the next. */
  signInStagger: { duration: 60 },
} as const satisfies Record<string, Motion>;

export type MotionName = keyof typeof MOTION;

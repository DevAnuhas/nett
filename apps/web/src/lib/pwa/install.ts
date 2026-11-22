/**
 * iOS has no install prompt: people add web apps from the Share menu. nett offers a quiet card
 * on iPhone and iPad when it is not already running from the Home Screen. Pure.
 */
export interface InstallContext {
  userAgent: string;
  maxTouchPoints: number;
  /** navigator.standalone (iOS) */
  standalone: boolean;
  /** matchMedia('(display-mode: standalone)') */
  displayModeStandalone: boolean;
  dismissed: boolean;
}

export const INSTALL_DISMISSED_KEY = 'nett-install-dismissed';

export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/u.test(userAgent)) return true;
  // iPadOS 13+ reports itself as a Mac; touch support gives it away.
  return /Macintosh/u.test(userAgent) && maxTouchPoints > 1;
}

export function shouldOfferIosInstall(ctx: InstallContext): boolean {
  if (ctx.dismissed || ctx.standalone || ctx.displayModeStandalone) return false;
  return isIos(ctx.userAgent, ctx.maxTouchPoints);
}

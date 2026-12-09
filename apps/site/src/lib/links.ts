/** True for a link that leaves the website (the web app, the App Store, a regulator): a plain anchor, not a client route. */
export function isExternal(href: string): boolean {
  return /^(?:https?:|mailto:)/u.test(href);
}

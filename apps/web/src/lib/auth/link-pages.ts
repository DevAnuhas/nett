/**
 * The pages an email link lands on while it still carries a live token: /auth/confirm (a token
 * hash, D-102) and /auth/continue (a session in the fragment, D-046). next.config.ts gives them
 * `Referrer-Policy: same-origin`: no other site gets the URL in a Referer, and this site's own posts
 * keep their Origin (under no-referrer a browser sends `Origin: null`, which the posts refuse). Pure.
 */
export const LINK_PAGES = ['/auth/confirm', '/auth/continue'] as const;

/**
 * What a visitor is told when the demo workspace can't be entered: the web's sign-in error
 * (apps/web/src/lib/auth/messages.ts) and the app API's refusal of POST /v1/demo/session
 * (packages/app-api/src/demo.ts), one sentence in one place. Pure and client-safe.
 */
export const DEMO_UNAVAILABLE_MESSAGE =
  'The demo is not available right now. Sign in with your email instead.';

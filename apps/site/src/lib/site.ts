/**
 * The addresses the website points at, each in one place. Not secrets and not configuration: a
 * change here is a change to what the site says, reviewed like any other copy.
 */

/** The website's own origin: canonical links and the sitemap. */
export const SITE_URL = 'https://nettsavings.com';

/** The web app. Signing in, Settings and everything that needs an account live there, never here. */
export const APP_URL = 'https://app.nettsavings.com';

/**
 * The App Store listing, once there is one. While it is null, /download says the app is coming and
 * shows no badge. Set it to the listing's `https://apps.apple.com/…` address and the page becomes
 * the real link, with Apple's badge.
 */
export const APP_STORE_URL: string | null = null;

/** The listing's name on the App Store (D-171). Everywhere else the product is "Nett". */
export const APP_STORE_NAME = 'Nett Savings';

/** Where the iPhone app is offered at launch (D-175). */
export const APP_STORE_AVAILABILITY = 'Sri Lanka';

/**
 * The oldest iOS the iPhone app runs on. site.test.ts holds it to the app's own build setting
 * (IPHONEOS_DEPLOYMENT_TARGET in apps/ios/Config/Base.xcconfig), so it is never just typed.
 */
export const IOS_MINIMUM = '26';

/**
 * The MCP server an assistant connects to. The one place the guide and the tool reference read it
 * from, and the only MCP address the website ever shows (docs/mcp-server.md).
 */
export const MCP_URL = 'https://mcp.nettsavings.com/mcp';

/** Help by email. Forwarded by Cloudflare Email Routing; nothing is stored on the way (D-158). */
export const SUPPORT_EMAIL = 'support@nettsavings.com';

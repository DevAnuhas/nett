/**
 * What Nett wants in App Store Connect (docs/appstore/README.md). Identifiers per docs/domains.md
 * §4; the subscription per docs/billing.md and D-171..D-175. The price, the free trial (an
 * introductory offer on the price screen), the app's own availability, the age rating and App
 * Privacy are set in App Store Connect's website, not here.
 *
 * The store texts below are working copy (proposed: owner to confirm, docs/appstore/listing.md).
 */

export type CapabilityType = 'APP_GROUPS' | 'ASSOCIATED_DOMAINS' | 'PUSH_NOTIFICATIONS' | 'APPLE_ID_AUTH';

export interface WantedBundleId {
  identifier: string;
  /** App Store Connect allows letters, digits and spaces. */
  name: string;
  capabilities: readonly CapabilityType[];
}

export interface WantedStore {
  /** The app's own bundle id; App Store Connect finds the app record by it. */
  appBundleId: string;
  bundleIds: readonly WantedBundleId[];
  subscriptionGroup: { referenceName: string; localizations: readonly { locale: string; name: string }[] };
  subscription: {
    productId: string;
    /** Only App Store Connect shows it (64 characters at most). */
    referenceName: string;
    period: 'ONE_MONTH';
    groupLevel: number;
    familySharable: boolean;
    /** Display name 2–30 characters, description up to 45. */
    localizations: readonly { locale: string; name: string; description: string }[];
    /** ISO 3166-1 alpha-3 territory ids. Sri Lanka only at launch (D-175). */
    territories: readonly string[];
  };
  betaGroup: { name: string };
}

/** The iPhone app's bundle id (docs/domains.md §4). */
export const NETT_APP_BUNDLE_ID = 'com.nettsavings.app';

export const NETT_STORE: WantedStore = {
  appBundleId: NETT_APP_BUNDLE_ID,
  bundleIds: [
    {
      identifier: NETT_APP_BUNDLE_ID,
      name: 'Nett',
      capabilities: ['APP_GROUPS', 'ASSOCIATED_DOMAINS', 'PUSH_NOTIFICATIONS', 'APPLE_ID_AUTH'],
    },
    { identifier: 'com.nettsavings.app.widgets', name: 'Nett Widgets', capabilities: ['APP_GROUPS'] },
    { identifier: 'com.nettsavings.app.share', name: 'Nett Share', capabilities: ['APP_GROUPS'] },
  ],
  subscriptionGroup: { referenceName: 'Nett', localizations: [{ locale: 'en-GB', name: 'Nett' }] },
  subscription: {
    productId: 'com.nettsavings.app.monthly',
    referenceName: 'Nett monthly',
    period: 'ONE_MONTH',
    groupLevel: 1,
    familySharable: false,
    localizations: [{ locale: 'en-GB', name: 'Nett', description: 'All of Nett, renewed every month' }],
    territories: ['LKA'],
  },
  betaGroup: { name: 'Nett team' },
};

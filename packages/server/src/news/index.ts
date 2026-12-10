/**
 * News (docs/email.md "Senders on nettsavings.com", D-176, D-188..D-191): the person's own consent
 * (recordConsent, getConsent), the `news` function's public calls (subscribeFromFooter, confirm,
 * unsubscribeOneClick, applyResendEvent) and the hourly jobs (newsJobs).
 */
export { getConsent, recordConsent } from './consent.ts';
export { confirm, subscribeFromFooter, unsubscribeOneClick } from './footer.ts';
export { applyResendEvent, parseResendEvent } from './webhook.ts';
export { newsJobs } from './jobs.ts';

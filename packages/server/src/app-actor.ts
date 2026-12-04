/**
 * The audit actor label of the iPhone app's calls: the app API signs the person in as a `web`
 * actor carrying this label (packages/app-api auth.ts), so every row such a call writes, the
 * use-cases' own included (`workspace.reset`), carries it. The web's activity log names the iPhone
 * by it.
 */
export const APP_ACTOR_LABEL = 'Nett for iPhone';

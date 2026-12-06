/** E2E configuration. Secrets come only from the environment, never from files in the repo. */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`E2E needs ${name}`);
  return value;
}

export const e2eEnv = {
  get baseUrl(): string {
    return process.env.E2E_BASE_URL ?? 'http://localhost:3000';
  },
  get supabaseUrl(): string {
    return required('E2E_SUPABASE_URL').replace(/\/+$/u, '');
  },
  get secretKey(): string {
    return required('E2E_SUPABASE_SECRET_KEY');
  },
  /** Email sign-in codes are live here (D-046): "on" only once SMTP and the templates are verified. */
  get emailCodes(): boolean {
    return process.env.E2E_EMAIL_CODES === 'on';
  },
  get functionsUrl(): string {
    return process.env.E2E_FUNCTIONS_URL ?? `${this.supabaseUrl}/functions/v1`;
  },
};

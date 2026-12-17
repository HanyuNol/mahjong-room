export function parseAccountsEnabled(raw: string | undefined): boolean {
  if (raw === undefined) return true;
  const normalized = raw.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0';
}

export const ACCOUNTS_ENABLED = parseAccountsEnabled(import.meta.env.VITE_ACCOUNTS_ENABLED);

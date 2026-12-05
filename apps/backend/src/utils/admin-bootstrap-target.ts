export const EXPECTED_PROD_PROJECT_REF = 'yepfgjehdstlxbpespun';
export const EXPECTED_BOOTSTRAP_OWNER_EMAIL = 'ousamajamal003@gmail.com';

export function isExpectedBootstrapOwnerEmail(value: string): boolean {
  return value.trim().toLowerCase() === EXPECTED_BOOTSTRAP_OWNER_EMAIL;
}

export function projectRefFromDatabaseUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const direct = /^db\.([a-z0-9-]{8,64})\.supabase\.co$/i.exec(url.hostname)?.[1];
    if (direct) return direct.toLowerCase();
    const projectHost = /^([a-z0-9-]{8,64})\.supabase\.co$/i.exec(url.hostname)?.[1];
    if (projectHost) return projectHost.toLowerCase();
    if (url.hostname.endsWith('.pooler.supabase.com')) {
      const username = decodeURIComponent(url.username);
      const ref = /(?:^|\.)([a-z0-9-]{8,64})$/i.exec(username)?.[1];
      return ref?.toLowerCase() ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

export function isExpectedProductionBootstrapTarget(env: Record<string, string | undefined>): boolean {
  const refs = [projectRefFromDatabaseUrl(env.DATABASE_URL), projectRefFromDatabaseUrl(env.DIRECT_URL)];
  return refs.every(ref => ref === EXPECTED_PROD_PROJECT_REF) &&
    env.SUPABASE_PROJECT_REF === EXPECTED_PROD_PROJECT_REF &&
    env.SUPABASE_URL === `https://${EXPECTED_PROD_PROJECT_REF}.supabase.co`;
}

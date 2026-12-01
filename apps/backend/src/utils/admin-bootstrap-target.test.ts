import { describe, expect, it } from 'vitest';
import { EXPECTED_BOOTSTRAP_OWNER_EMAIL, EXPECTED_PROD_PROJECT_REF, isExpectedBootstrapOwnerEmail, isExpectedProductionBootstrapTarget, projectRefFromDatabaseUrl } from './admin-bootstrap-target.js';

const correctTarget = {
  DATABASE_URL: `postgresql://runtime:secret@db.${EXPECTED_PROD_PROJECT_REF}.supabase.co:5432/postgres`,
  DIRECT_URL: `postgresql://runtime:secret@${EXPECTED_PROD_PROJECT_REF}.supabase.co:5432/postgres`,
  SUPABASE_PROJECT_REF: EXPECTED_PROD_PROJECT_REF,
  SUPABASE_URL: `https://${EXPECTED_PROD_PROJECT_REF}.supabase.co`,
};

describe('production administrator bootstrap target', () => {
  it('pins the approved one-time bootstrap recipient', () => {
    expect(isExpectedBootstrapOwnerEmail(` ${EXPECTED_BOOTSTRAP_OWNER_EMAIL.toUpperCase()} `)).toBe(true);
    expect(isExpectedBootstrapOwnerEmail('someone-else@example.com')).toBe(false);
  });

  it('extracts project identity from direct, project-host and pooler URLs', () => {
    expect(projectRefFromDatabaseUrl(correctTarget.DATABASE_URL)).toBe(EXPECTED_PROD_PROJECT_REF);
    expect(projectRefFromDatabaseUrl(correctTarget.DIRECT_URL)).toBe(EXPECTED_PROD_PROJECT_REF);
    expect(projectRefFromDatabaseUrl(`postgresql://postgres.${EXPECTED_PROD_PROJECT_REF}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres`))
      .toBe(EXPECTED_PROD_PROJECT_REF);
    expect(projectRefFromDatabaseUrl('not-a-url')).toBeNull();
  });

  it('accepts only matching database and storage project identities', () => {
    expect(isExpectedProductionBootstrapTarget(correctTarget)).toBe(true);
    expect(isExpectedProductionBootstrapTarget({ ...correctTarget, DATABASE_URL: 'postgresql://runtime:secret@db.otherproject.supabase.co/postgres' })).toBe(false);
    expect(isExpectedProductionBootstrapTarget({ ...correctTarget, DIRECT_URL: undefined })).toBe(false);
    expect(isExpectedProductionBootstrapTarget({ ...correctTarget, SUPABASE_PROJECT_REF: 'otherproject' })).toBe(false);
    expect(isExpectedProductionBootstrapTarget({ ...correctTarget, SUPABASE_URL: 'https://otherproject.supabase.co' })).toBe(false);
  });
});

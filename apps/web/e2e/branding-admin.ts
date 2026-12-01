import type { PhoneMenu } from '@rede-social/contracts/branding';
import postgres from 'postgres';

/**
 * Spec-only helpers of the Marca tab spec (02-14). `admin.ts` is 02-12's (import only); this file
 * owns the two direct reads/writes the branding tests need — a VERIFIED primary host for the
 * throwaway tenant (so `GET /v1/public/tenants/by-host` answers for it) and the raw `branding`
 * jsonb (read, and since 2026-10-09 its `look` written for the tenant lane's spec) — through the
 * same superuser connection shape `admin.ts` uses. Application code never does either. Values are
 * read, never printed.
 */

let client: ReturnType<typeof postgres> | null = null;
function sql() {
  client ??= postgres(
    process.env.PLAYWRIGHT_DB_URL ?? 'postgres://postgres:postgres@127.0.0.1:54322/postgres',
    { prepare: false, max: 1 },
  );
  return client;
}

/** Release the fixture connection (call from `test.afterAll` so Playwright can exit). */
export async function closeBrandingAdmin(): Promise<void> {
  await client?.end();
  client = null;
}

/**
 * Inserts a verified primary host for the tenant with `slug` — the same row 02-13's integration test
 * writes (`verified_at` is the resolver's predicate, `verification_status` the panel's).
 */
export async function insertVerifiedHost(slug: string, host: string): Promise<void> {
  const rows = await sql()`
    insert into public.tenant_domains (host, tenant_id, is_primary, verified_at, verification_status)
    select ${host}, t.id, true, now(), 'verified' from public.tenants t where t.slug = ${slug}
    returning id`;
  if (rows.length === 0) throw new Error(`tenant ${slug} not found for host ${host}`);
}

export type TenantBrandingRow = {
  logoUrl: string | null;
  iconUrl: string | null;
  faviconUrl: string | null;
  iconUrls: Record<string, string> | null;
  iconVersion: number;
  colors: { primary: string; secondary: string };
};

/** The raw `tenants.branding` jsonb of a slug, with every key defaulted (what the API persisted). */
export async function getTenantBranding(slug: string): Promise<TenantBrandingRow> {
  const rows = await sql()<{ branding: Record<string, unknown> | null }[]>`
    select branding from public.tenants where slug = ${slug}`;
  const b = rows[0]?.branding;
  if (!b) throw new Error(`tenant ${slug} not found`);
  const colors = (b.colors ?? {}) as { primary?: string; secondary?: string };
  return {
    logoUrl: (b.logoUrl as string | undefined) ?? null,
    iconUrl: (b.iconUrl as string | undefined) ?? null,
    faviconUrl: (b.faviconUrl as string | undefined) ?? null,
    iconUrls: (b.iconUrls as Record<string, string> | undefined) ?? null,
    iconVersion: (b.iconVersion as number | undefined) ?? 0,
    colors: { primary: colors.primary ?? '', secondary: colors.secondary ?? '' },
  };
}

/** The stored `tenants.display_name` of a slug (08-06: the tenant lane's name card). */
export async function getTenantDisplayName(slug: string): Promise<string | null> {
  const rows = await sql()<{ display_name: string }[]>`
    select display_name from public.tenants where slug = ${slug}`;
  return rows[0]?.display_name ?? null;
}

/**
 * Writes a look straight into `tenants.branding.look` (2026-10-09), or removes it with `null`: the
 * tenant lane has no route to save one, and its Marca screen must show the look as it is SAVED. The
 * value must pass the brand contract's `brandLookSchema` (known tone ids, `#rrggbb` colours), or every
 * read of the tenant's brand throws.
 */
export async function setTenantLook(
  slug: string,
  look: Record<string, unknown> | null,
): Promise<void> {
  const rows = look
    ? await sql()`
        update public.tenants
        set branding = jsonb_set(coalesce(branding, '{}'::jsonb), '{look}', ${JSON.stringify(look)}::jsonb)
        where slug = ${slug}
        returning id`
    : await sql()`
        update public.tenants set branding = coalesce(branding, '{}'::jsonb) - 'look'
        where slug = ${slug}
        returning id`;
  if (rows.length === 0) throw new Error(`tenant ${slug} not found`);
}

/**
 * Writes the phone menu straight into `tenants.branding.phoneMenu` (12.8-11), or removes it with
 * `null`, and answers what was stored BEFORE the call (`null` when the key was absent), so a case
 * restores exactly what it found. The five-slot top bar of Phase 12.8 exists only after a menu saved
 * before the phase (two top items and no lupa), and the app reads the stored menu on the next load,
 * so the spec saves that shape the way an older save left it. The value must pass the contract's
 * `validatePhoneMenu` (the bar holds two to six keys, the top at most two, `home` stays in the bar).
 *
 * LOCAL STACK ONLY (the default URL is the local database; a hosted project is never written).
 * It writes the ONE jsonb key `phoneMenu` of the tenant's `branding` and nothing else.
 *
 * **Recovery after a killed run** (SIGKILL skips a spec's `finally` and `afterAll`, and the legacy
 * menu would stay saved on the demo tenant): call `setTenantPhoneMenu('rede-demo', null)`, or run on
 * the local database `update public.tenants set branding = branding - 'phoneMenu' where slug =
 * 'rede-demo'`. As a safeguard, a write whose menu equals the one already stored is read as the
 * leftover of such a run: it answers `null`, so the leftover is never "restored" as the previous
 * value.
 */
export async function setTenantPhoneMenu(
  slug: string,
  menu: PhoneMenu | null,
): Promise<PhoneMenu | null> {
  const rows = await sql()<{ branding: Record<string, unknown> | null }[]>`
    select branding from public.tenants where slug = ${slug}`;
  const row = rows[0];
  if (!row) throw new Error(`tenant ${slug} not found`);
  const stored = (row.branding?.phoneMenu as PhoneMenu | undefined) ?? null;
  const leftover =
    menu !== null && stored !== null && JSON.stringify(stored) === JSON.stringify(menu);

  if (menu) {
    await sql()`
      update public.tenants
      set branding = jsonb_set(coalesce(branding, '{}'::jsonb), '{phoneMenu}', ${JSON.stringify(menu)}::jsonb)
      where slug = ${slug}`;
  } else {
    await sql()`
      update public.tenants set branding = coalesce(branding, '{}'::jsonb) - 'phoneMenu'
      where slug = ${slug}`;
  }
  return leftover ? null : stored;
}

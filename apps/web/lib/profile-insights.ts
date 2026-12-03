import type { TenantRole } from '@rede-social/contracts';

/**
 * 2026-12-03 — the profile's "Insights" (the product owner: "os KPIs lá embaixo ficaram desconexos
 * depois do feed; coloca do lado do círculo de editar e de configurações um negocinho tipo BI, três
 * escadinhas"; then: "as publicações devem permanecer onde estavam, e quando o user apertar os
 * insights somente o conteúdo pra baixo da foto de perfil deve mudar, ele não deve ir para uma tela só
 * de insight"). The numbers that sat under the publications grid of `/perfil` (an infinite list, so
 * they were only reached after its last page) now take the place of everything under the hero when
 * the bar-chart circle beside the pencil and the gear is pressed:
 * - `admin_tenant` → the owner's panel ("Visão do dono", `OwnerPanelSection`), whose links are
 *   `/perfil?area=…` as before (`OWNER_PANEL_PATH`);
 * - `member` → "Sua atividade" (`ProfileActivity`), the member's own numbers;
 * - `support_tenant` → nothing: no circle, and the profile never switches.
 *
 * Same route, same reads (`GET /v1/dashboard/*`, already made by `/perfil` before), front only. The
 * hero stays mounted: the circle swaps the view in the browser (`ProfileInsightsToggle`), and the
 * address says which one is open, so a reload, a shared link and the back button agree with it.
 */

/** The profile's own address: the view without the insights. */
export const PROFILE_PATH = '/perfil';

/** The query key and value that open the insights on `PROFILE_PATH`. */
export const INSIGHTS_VIEW_KEY = 'view';
export const INSIGHTS_VIEW_VALUE = 'insights';

/** The profile with the insights open (the circle's address when they are closed). */
export const PROFILE_INSIGHTS_HREF = `${PROFILE_PATH}?${INSIGHTS_VIEW_KEY}=${INSIGHTS_VIEW_VALUE}`;

/** What the insights show a role, or `null` for a role that has none. */
export type ProfileInsightsKind = 'owner' | 'member';

export function profileInsightsKind(role: TenantRole): ProfileInsightsKind | null {
  if (role === 'admin_tenant') return 'owner';
  if (role === 'member') return 'member';
  return null;
}

/** The part of `URLSearchParams` (and Next's read-only copy) the decision reads. */
export interface InsightsQuery {
  get(name: string): string | null;
  has(name: string): boolean;
}

/**
 * Whether the insights are open for this address: `?view=insights`, or, for the owner, any step of
 * the panel (every panel link carries `?area=`, `isOwnerPanelQuery`), so a tab, a list or a detail
 * of the panel opens with the panel in view. A role without insights never opens them.
 */
export function insightsOpen(query: InsightsQuery, kind: ProfileInsightsKind | null): boolean {
  if (kind === null) return false;
  if (query.get(INSIGHTS_VIEW_KEY) === INSIGHTS_VIEW_VALUE) return true;
  return kind === 'owner' && query.has('area');
}

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The address that opens the insights the server just rendered: the page's own address when it
 * already opens them (a panel step, `?area=membros…`, whose panel is the one in the html), else
 * `PROFILE_INSIGHTS_HREF` (the panel's Visão geral, the default the server rendered). Closing and
 * opening again in the browser never reaches the server, so the circle must reopen exactly what is
 * on the page. Every key goes along, encoded.
 */
export function insightsOpenHref(query: SearchParams, kind: ProfileInsightsKind): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') params.append(key, value);
    else if (Array.isArray(value)) for (const item of value) params.append(key, item);
  }
  return insightsOpen(params, kind) ? `${PROFILE_PATH}?${params}` : PROFILE_INSIGHTS_HREF;
}

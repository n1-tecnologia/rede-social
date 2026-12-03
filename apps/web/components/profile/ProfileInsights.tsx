'use client';

import { cn } from '@rede-social/ui';
import { ChartNoAxesColumnIncreasing, ChevronLeft } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import {
  INSIGHTS_VIEW_VALUE,
  insightsOpen,
  PROFILE_PATH,
  type ProfileInsightsKind,
} from '@/lib/profile-insights';
import { PROFILE_HERO_ACTION } from './ProfileHero';

/** The region the circle opens (one per page: the own profile). */
export const PROFILE_INSIGHTS_ID = 'perfil-insights';

/**
 * The circle while the insights are open: solid white with a dark icon, so the pressed state reads
 * on any tenant gradient (the closed circle is the hero's glass, `PROFILE_HERO_ACTION`).
 */
export const PROFILE_HERO_ACTION_ON =
  'bg-white text-black hover:bg-white/90 focus-visible:ring-offset-white';

/** The insights state of the current address, re-read on every history change (Next syncs it). */
function useInsightsOpen(kind: ProfileInsightsKind): boolean {
  return insightsOpen(useSearchParams(), kind);
}

/**
 * A plain click on a swap link: only the address moves (`window.history.pushState`, which Next syncs
 * with `useSearchParams` without rendering the route again). A modified click (a new tab or window)
 * is left to the browser, which loads the address through the server. Returns whether it swapped.
 */
function swapOnPlainClick(event: MouseEvent<HTMLAnchorElement>, href: string): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  event.preventDefault();
  window.history.pushState(null, '', href);
  return true;
}

export interface ProfileInsightsToggleProps {
  kind: ProfileInsightsKind;
  /** The circle's accessible name, from the catalog ("Insights"). */
  label: string;
  /**
   * The address that opens the insights the server rendered (`insightsOpenHref`): a panel step the
   * page was loaded on (`?area=membros…`), else `?view=insights`.
   */
  openHref: string;
}

/**
 * The hero's bar-chart circle (2026-12-03), first of the corner icons: it opens the insights IN PLACE
 * of everything under the hero and closes them again (`aria-expanded`). A real link, so a click
 * before hydration, a new tab or a reload all land on the same view through the server; a plain
 * click only pushes the address (`window.history.pushState`, which Next syncs with
 * `useSearchParams` without rendering the route again), so the hero never remounts and the swap is
 * instant. Opening goes back to the panel step the server rendered (`openHref`), so the address
 * always matches the panel on screen.
 */
export function ProfileInsightsToggle({ kind, label, openHref }: ProfileInsightsToggleProps) {
  const open = useInsightsOpen(kind);
  const href = open ? PROFILE_PATH : openHref;

  return (
    <a
      href={href}
      onClick={(event) => swapOnPlainClick(event, href)}
      aria-label={label}
      aria-expanded={open}
      aria-controls={PROFILE_INSIGHTS_ID}
      data-profile-action
      data-profile-insights-toggle
      className={cn(PROFILE_HERO_ACTION, open && PROFILE_HERO_ACTION_ON)}
    >
      <ChartNoAxesColumnIncreasing aria-hidden size={20} />
    </a>
  );
}

export interface ProfileInsightsViewProps {
  kind: ProfileInsightsKind;
  /** Everything the profile shows under the hero: the counts, the grid, the sections. */
  profile: ReactNode;
  /** What the circle opens in its place: the owner's panel or "Sua atividade". */
  insights: ReactNode;
}

/**
 * The content under the hero: the profile's or the insights', by the address. Both are rendered by
 * the server (the same reads `/perfil` always made) and the closed one is `hidden`, so switching never
 * waits for the network and a hidden infinite grid loads nothing (its sentinel is never on screen).
 */
export function ProfileInsightsView({ kind, profile, insights }: ProfileInsightsViewProps) {
  const open = useInsightsOpen(kind);
  return (
    <>
      <div data-profile-view="profile" hidden={open} className="flex flex-col gap-8">
        {profile}
      </div>
      <div
        id={PROFILE_INSIGHTS_ID}
        data-profile-view={INSIGHTS_VIEW_VALUE}
        hidden={!open}
        className="flex flex-col gap-8"
      >
        {insights}
      </div>
    </>
  );
}

export interface ProfileInsightsBackProps {
  /** The button's accessible name, from the catalog ("Voltar ao perfil"). */
  label: string;
}

/**
 * "Voltar" at the head of the insights (2026-12-03, in place of the owner panel's tenant mark): it
 * closes them like the hero's circle, back to the profile's own address, and brings the profile's top
 * (the hero) back into view, since a panel step lands the page on the panel, below the hero. A real
 * link to `/perfil`, so a click before hydration or a new tab still lands on the profile.
 */
export function ProfileInsightsBack({ label }: ProfileInsightsBackProps) {
  return (
    <a
      href={PROFILE_PATH}
      onClick={(event) => {
        if (!swapOnPlainClick(event, PROFILE_PATH)) return;
        const root = document.getElementById('app-scroll');
        if (!root || root.scrollTop === 0) return;
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        root.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
      }}
      aria-label={label}
      data-profile-insights-back
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-bg-input text-text transition-colors hover:bg-bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
    >
      <ChevronLeft aria-hidden size={22} />
    </a>
  );
}

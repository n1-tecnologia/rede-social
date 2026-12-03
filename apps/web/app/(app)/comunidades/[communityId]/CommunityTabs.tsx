'use client';

import {
  AttachmentRow,
  ProfilePostGrid,
  type ProfilePostTileLabels,
} from '@rede-social/module-feed/ui';
import { Button, cn, EmptyState, InfiniteScroll, Skeleton, useToast } from '@rede-social/ui';
import {
  Clapperboard,
  FileText,
  Grid3x3,
  House,
  Image as ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ProfileGridError } from '@/components/profile/ProfileGridError';
import { ProfileGridSkeleton } from '@/components/profile/ProfileGridSkeleton';
import {
  COMMUNITY_TABS,
  type CommunityDocumentRow,
  type CommunityLazyTab,
  type CommunityTab,
  scansCommunityTab,
  searchWithCommunityTab,
} from '@/lib/community-tabs';
import type { ProfileGridTileView } from '@/lib/profile-grid-view';
import { loadCommunityTabPageAction } from './tab-actions';

export interface CommunityTabsLabels {
  /** The tab row's name: "Conteúdo de {community}", already interpolated. */
  tablist: string;
  tabs: Record<CommunityTab, string>;
  loading: string;
  loadedMore: string;
  empty: Record<CommunityLazyTab, { title: string; body: string }>;
  /** A scanning tab found nothing in the newest posts, but older ones remain. */
  older: { title: string; body: string; action: string };
  errors: { first: string; more: string; retry: string };
  /** "Publicado por {name}", the raw template: the client puts the name in. */
  documentBy: string;
  documentOpen: string;
  downloadError: string;
}

export interface CommunityTabsProps {
  communityId: string;
  initialTab: CommunityTab;
  /** The feed tab: the page's own `CommunityPosts`, rendered by the server. */
  feed: ReactNode;
  /** The grid tab's first page, mapped from the SAME first read as the feed (null when it failed). */
  initialGrid: { tiles: ProfileGridTileView[]; cursor: string | null } | null;
  labels: CommunityTabsLabels;
  tileLabels: ProfilePostTileLabels;
  locale: string;
  /** The tenant's zone, for the documents' dates. */
  timeZone: string;
}

const ICONS: Record<CommunityTab, LucideIcon> = {
  feed: House,
  grade: Grid3x3,
  videos: Clapperboard,
  documentos: FileText,
  estaticos: ImageIcon,
};

type PanelState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  tiles: ProfileGridTileView[];
  documents: CommunityDocumentRow[];
  cursor: string | null;
  /** How many posts the last request kept: 0 on a scanning tab means "look further back by hand". */
  lastFound: number;
  moreFailed: boolean;
  /** A "look further back" request in flight. */
  busy: boolean;
};

const IDLE: PanelState = {
  status: 'idle',
  tiles: [],
  documents: [],
  cursor: null,
  lastFound: 0,
  moreFailed: false,
  busy: false,
};

const TAB_CLASSES =
  'relative flex h-12 items-center justify-center text-text-tertiary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand motion-reduce:transition-none after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-current after:opacity-0';

/**
 * 2026-12-01 (the product owner: "coloca abaixo dos destaques ... cinco ali ... exatamente como no
 * perfil do instagram"): the community's content under the highlights, in five tabs drawn as an
 * Instagram profile draws its row: one icon per tab, the chosen one in the text colour with a hairline
 * under it. Feed (the house, the page's own list), Grade, Vídeos, Documentos and Posts estáticos.
 *
 * The feed panel is the server's `CommunityPosts` and stays mounted while hidden, so going back to it
 * keeps the posts already loaded. Every other tab loads on its first visit (`loadCommunityTabPageAction`)
 * and keeps its pages for the rest of the visit. The chosen tab lives in the address (`?aba=`), written
 * with `history.replaceState`, so a reload or a shared link opens on it without a server round trip on
 * every switch.
 */
export function CommunityTabs({
  communityId,
  initialTab,
  feed,
  initialGrid,
  labels,
  tileLabels,
  locale,
  timeZone,
}: CommunityTabsProps) {
  const baseId = useId();
  const [active, setActive] = useState<CommunityTab>(initialTab);
  const [panels, setPanels] = useState<Record<CommunityLazyTab, PanelState>>(() => ({
    grade: initialGrid
      ? {
          ...IDLE,
          status: 'ready',
          tiles: initialGrid.tiles,
          cursor: initialGrid.cursor,
          lastFound: 1,
        }
      : IDLE,
    videos: IDLE,
    documentos: IDLE,
    estaticos: IDLE,
  }));
  const [announcement, setAnnouncement] = useState({ seq: 0, text: '' });
  const panelsRef = useRef(panels);
  panelsRef.current = panels;
  const inFlight = useRef(new Set<CommunityLazyTab>());
  const mounted = useRef(true);
  const tabRefs = useRef<Partial<Record<CommunityTab, HTMLButtonElement | null>>>({});
  const tablistRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const patch = useCallback((tab: CommunityLazyTab, next: Partial<PanelState>) => {
    setPanels((previous) => ({ ...previous, [tab]: { ...previous[tab], ...next } }));
  }, []);

  /** The first page of a tab (`first`) or the next one from its cursor (`more`). */
  const load = useCallback(
    async (tab: CommunityLazyTab, mode: 'first' | 'more') => {
      if (inFlight.current.has(tab)) return;
      const current = panelsRef.current[tab];
      if (mode === 'more' && current.cursor === null) return;
      inFlight.current.add(tab);
      if (mode === 'first') patch(tab, { ...IDLE, status: 'loading' });
      else patch(tab, { busy: true, moreFailed: false });

      let outcome: Awaited<ReturnType<typeof loadCommunityTabPageAction>> = { ok: false };
      try {
        outcome = await loadCommunityTabPageAction(
          communityId,
          tab,
          mode === 'first' ? null : current.cursor,
        );
      } catch (error) {
        console.error('communities.tab_load_failed', { tab, error: String(error) });
      } finally {
        inFlight.current.delete(tab);
      }
      if (!mounted.current) return;
      if (!outcome?.ok) {
        patch(tab, mode === 'first' ? { status: 'error' } : { busy: false, moreFailed: true });
        return;
      }
      const base = mode === 'first' ? IDLE : panelsRef.current[tab];
      const knownTiles = new Set(base.tiles.map((tile) => tile.id));
      const knownRows = new Set(base.documents.map((row) => row.key));
      const tiles = [...base.tiles, ...outcome.tiles.filter((tile) => !knownTiles.has(tile.id))];
      const documents = [
        ...base.documents,
        ...outcome.documents.filter((row) => !knownRows.has(row.key)),
      ];
      patch(tab, {
        status: 'ready',
        tiles,
        documents,
        cursor: outcome.nextCursor,
        lastFound: outcome.found,
        moreFailed: false,
        busy: false,
      });
      if (mode === 'more' && outcome.found > 0) {
        setAnnouncement((previous) => ({ seq: previous.seq + 1, text: labels.loadedMore }));
      }
    },
    [communityId, labels.loadedMore, patch],
  );

  // A lazy tab reads its first page the first time it is shown (on arrival too, for `?aba=`).
  useEffect(() => {
    if (active === 'feed') return;
    if (panels[active].status === 'idle') void load(active, 'first');
  }, [active, panels, load]);

  const choose = useCallback((tab: CommunityTab) => {
    setActive(tab);
    const { pathname, search, hash } = window.location;
    window.history.replaceState(
      null,
      '',
      `${pathname}${searchWithCommunityTab(search, tab)}${hash}`,
    );
    // Deep in the feed, a shorter tab would leave the reader past its end: bring the row back up.
    const row = tablistRef.current;
    if (row && row.getBoundingClientRect().top < 0) row.scrollIntoView({ block: 'start' });
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = COMMUNITY_TABS.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    const tab = COMMUNITY_TABS[next];
    if (!tab) return;
    choose(tab);
    tabRefs.current[tab]?.focus();
  };

  const dateFormat = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone,
      });
    } catch {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    }
  }, [locale, timeZone]);

  const tabId = (tab: CommunityTab) => `${baseId}-tab-${tab}`;
  const panelId = (tab: CommunityTab) => `${baseId}-panel-${tab}`;

  const renderLazy = (tab: CommunityLazyTab) => {
    const state = panels[tab];
    const isDocuments = tab === 'documentos';
    if (state.status === 'idle' || state.status === 'loading') {
      return isDocuments ? (
        <DocumentsSkeleton label={labels.loading} />
      ) : (
        <ProfileGridSkeleton label={labels.loading} rows={2} />
      );
    }
    if (state.status === 'error') {
      return (
        <ProfileGridError
          kind="more"
          message={labels.errors.first}
          retryLabel={labels.errors.retry}
          onRetry={() => void load(tab, 'first')}
        />
      );
    }
    const count = isDocuments ? state.documents.length : state.tiles.length;
    const hasMore = state.cursor !== null;
    // A scanning tab whose last request kept nothing waits for a tap before reading further back:
    // the reader decides how far to dig, never an endless chain of requests.
    const byHand = hasMore && scansCommunityTab(tab) && state.lastFound === 0;
    if (count === 0 && !hasMore) {
      return (
        <EmptyState
          variant="plain"
          icon={ICONS[tab]}
          title={labels.empty[tab].title}
          body={labels.empty[tab].body}
          className="[&_p]:break-words"
        />
      );
    }
    return (
      <>
        {count === 0 ? null : isDocuments ? (
          <DocumentsList
            rows={state.documents}
            labelledBy={tabId(tab)}
            dateFormat={dateFormat}
            labels={labels}
          />
        ) : (
          <ProfilePostGrid labelledBy={tabId(tab)} tiles={state.tiles} labels={tileLabels} />
        )}
        {byHand ? (
          <div
            data-community-tab-older
            className="flex flex-col items-center gap-3 px-6 py-8 text-center"
          >
            {count === 0 ? (
              <>
                <p className="text-sm font-semibold text-text">{labels.older.title}</p>
                <p className="text-sm font-normal text-text-secondary">{labels.older.body}</p>
              </>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              hitArea
              disabled={state.busy}
              aria-busy={state.busy || undefined}
              onClick={() => void load(tab, 'more')}
            >
              {state.busy ? labels.loading : labels.older.action}
            </Button>
          </div>
        ) : (
          <InfiniteScroll
            hasMore={hasMore}
            onLoadMore={() => load(tab, 'more')}
            enabled={active === tab && !state.moreFailed}
            rootMargin="0px 0px 400px 0px"
            skeleton={
              isDocuments ? (
                <DocumentsSkeleton label="" rows={1} />
              ) : (
                <ProfileGridSkeleton rows={1} decorative label="" />
              )
            }
          />
        )}
        {state.moreFailed ? (
          <ProfileGridError
            kind="more"
            message={labels.errors.more}
            retryLabel={labels.errors.retry}
            onRetry={() => void load(tab, 'more')}
          />
        ) : null}
      </>
    );
  };

  return (
    <div data-community-tabs className="flex flex-col">
      <div
        ref={tablistRef}
        role="tablist"
        aria-label={labels.tablist}
        // A phone splits the row in five equal cells; from `md` the tabs sit centred, each as wide as
        // its name, like the desktop Instagram profile.
        className="grid scroll-mt-16 grid-cols-5 border-b border-border md:flex md:scroll-mt-0 md:justify-center md:gap-10"
      >
        {COMMUNITY_TABS.map((tab, index) => {
          const Icon = ICONS[tab];
          const selected = active === tab;
          return (
            <button
              key={tab}
              ref={(node) => {
                tabRefs.current[tab] = node;
              }}
              type="button"
              role="tab"
              id={tabId(tab)}
              aria-selected={selected}
              aria-controls={panelId(tab)}
              tabIndex={selected ? 0 : -1}
              title={labels.tabs[tab]}
              data-community-tab={tab}
              onClick={() => choose(tab)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(TAB_CLASSES, selected && 'text-text after:opacity-100')}
            >
              <Icon
                aria-hidden
                size={24}
                strokeWidth={selected ? 2.1 : 1.6}
                className="size-6 shrink-0 md:size-[18px]"
              />
              {/* Instagram's row: the icon alone on a phone; from `md` a small uppercase name beside it. */}
              <span className="sr-only md:not-sr-only md:ml-2 md:whitespace-nowrap md:text-[11px] md:font-semibold md:uppercase md:tracking-[0.08em]">
                {labels.tabs[tab]}
              </span>
            </button>
          );
        })}
      </div>

      {COMMUNITY_TABS.map((tab) => (
        <div
          key={tab}
          role="tabpanel"
          id={panelId(tab)}
          aria-labelledby={tabId(tab)}
          hidden={active !== tab}
          data-community-panel={tab}
          // The grids run edge to edge with the profile grid's hairline gap under the row.
          className={tab === 'feed' ? undefined : 'pt-0.5 pb-6'}
        >
          {tab === 'feed' ? feed : renderLazy(tab)}
        </div>
      ))}

      <p role="status" aria-live="polite" className="sr-only" data-community-tabs-status>
        <span key={announcement.seq}>{announcement.text}</span>
      </p>
    </div>
  );
}

/**
 * The "Documentos" tab: one download row per file (the card's own `AttachmentRow`), and under it who
 * posted it, when, and the way to the post. The only part of the tabs that raises a toast (a failed
 * download), so it is the only one that needs the shell's `ToastProvider`.
 */
function DocumentsList({
  rows,
  labelledBy,
  dateFormat,
  labels,
}: {
  rows: readonly CommunityDocumentRow[];
  labelledBy: string;
  dateFormat: Intl.DateTimeFormat;
  labels: CommunityTabsLabels;
}) {
  const toast = useToast();
  const downloadFailed = useCallback(() => {
    toast.show({ tone: 'error', message: labels.downloadError });
  }, [toast, labels.downloadError]);
  return (
    <ul
      // biome-ignore lint/a11y/noRedundantRoles: preflight strips the list semantics in WebKit
      role="list"
      aria-labelledby={labelledBy}
      data-community-documents
      className="flex flex-col gap-3 px-4 pt-4"
    >
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-1.5">
          <AttachmentRow attachment={row.attachment} onError={downloadFailed} />
          <p className="flex flex-wrap items-center gap-x-2 px-1 text-xs font-normal text-text-tertiary">
            <span className="min-w-0 truncate">{`${labels.documentBy.replace('{name}', row.authorName)} · ${formatDay(dateFormat, row.createdAt)}`}</span>
            <Link
              href={row.href}
              className="rounded font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {labels.documentOpen}
            </Link>
          </p>
        </li>
      ))}
    </ul>
  );
}

function formatDay(format: Intl.DateTimeFormat, iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : format.format(date);
}

/**
 * The documents tab's placeholder: download rows at their final height, so nothing jumps. With a
 * label it is the tab's loading status; without one (the infinite scroll's tail) it is decoration.
 */
function DocumentsSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  const bars = Array.from({ length: rows }, (_, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders, never reordered
    <div key={index} className="flex flex-col gap-1.5">
      <Skeleton className="h-[60px] w-full rounded-xl" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  ));
  // The profile grid's skeleton pattern (`ProfileGridSkeleton`): a busy, named group.
  return label ? (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this is a named busy region (UI-D-901).
    <div role="group" aria-busy="true" aria-label={label} className="flex flex-col gap-3 px-4 pt-4">
      {bars}
    </div>
  ) : (
    <div aria-hidden className="flex flex-col gap-3 px-4 pt-4">
      {bars}
    </div>
  );
}

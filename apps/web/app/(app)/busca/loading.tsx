import { Skeleton } from '@rede-social/ui';

/**
 * `/busca` loading (UI-D-928, SRCH-25): the `PageHeader` bar and a 44 px pill where the field goes. It
 * cannot read `?q=`, so it draws no cards: the cards' own skeleton is the surface's, once the term is
 * known.
 *
 * The header is redrawn rather than rendered (the `/notificacoes` and `/post/[postId]` rule): `PageHeader`
 * is a client component whose title is a catalog string, and a boundary that only holds 44x44 of chrome
 * for a beat needs neither. Same geometry as the primitive, its `-0.5rem` sticky offset included.
 */
export default function SearchLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col" aria-busy>
      <div className="ui-page-header sticky top-[-0.5rem] z-40 flex items-center gap-1 px-2 py-1 md:static md:px-0">
        <Skeleton variant="circle" className="h-11 w-11" />
        <Skeleton variant="text" width={110} className="h-4" />
      </div>
      <div className="px-4 pt-2 pb-3">
        <Skeleton variant="rect" className="h-11 rounded-full" />
      </div>
    </div>
  );
}

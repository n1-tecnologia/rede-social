'use client';

import { Button, buttonClasses } from '@rede-social/ui';

export type ProfileGridErrorProps =
  | {
      /** The first page failed: the grid is replaced by the line, with the shipped reload link. */
      kind: 'first';
      message: string;
      retryLabel: string;
      /** The page's own URL: the link reloads the route, exactly as `SocialProfileData`'s error. */
      retryHref: string;
    }
  | {
      /** A later page failed: the tiles stay and the line sits under the last row. */
      kind: 'more';
      message: string;
      retryLabel: string;
      /** Re-arms the sentinel; it never fetches by itself and never reloads the route. */
      onRetry: () => void;
    };

/**
 * The grid's two inline failure lines (12.6, UI-D-901): a 14/400 `text-danger` sentence and an
 * `outline` `sm` button or link "Tentar novamente". The first-page line sits inside `border-y
 * border-border` like the counts error row and its retry is the plain reload anchor; the later-page
 * line has no border and its retry is a button, because the route is not reloaded. The sentence is the
 * catalog's and never carries a status, a code or the server's words.
 */
export function ProfileGridError(props: ProfileGridErrorProps) {
  const chrome = 'flex flex-col items-center gap-3 px-4 py-4 text-center';

  if (props.kind === 'first') {
    return (
      <div data-testid="profile-grid-error" className={`${chrome} border-y border-border`}>
        <p className="text-sm font-normal text-danger">{props.message}</p>
        <a
          href={props.retryHref}
          className={buttonClasses({ variant: 'outline', size: 'sm', hitArea: true })}
        >
          {props.retryLabel}
        </a>
      </div>
    );
  }

  return (
    <div data-testid="profile-grid-error" className={chrome}>
      <p className="text-sm font-normal text-danger">{props.message}</p>
      <Button type="button" variant="outline" size="sm" hitArea onClick={props.onRetry}>
        {props.retryLabel}
      </Button>
    </div>
  );
}

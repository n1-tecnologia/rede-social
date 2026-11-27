import { buttonClasses, EmptyState } from '@rede-social/ui';
import { Camera } from 'lucide-react';
import Link from 'next/link';

export interface ProfileGridEmptyProps {
  /** The owner's title ("Você ainda não publicou") or the visitor's ("Nenhuma publicação ainda"). */
  title: string;
  body: string;
  /** The owner's one link, drawn only when the viewer may publish. The visitor never has one. */
  action?: { href: string; label: string };
}

/**
 * The grid's empty state (12.6, UI-D-908): the shipped `EmptyState variant="plain"` with the `Camera`
 * icon under the section heading. It is reached only from an OPEN answer with zero tiles: a viewer
 * behind the lock never gets one, because the API's answer for them is the lock before any post is
 * known. The link is `outline` on purpose: the screen's brand fills are the composer's. The body keeps
 * the primitive's `max-w-[260px]` wrapping and `break-words` so a long display name never overflows.
 */
export function ProfileGridEmpty({ title, body, action }: ProfileGridEmptyProps) {
  return (
    <div data-testid="profile-grid-empty">
      <EmptyState
        variant="plain"
        icon={Camera}
        title={title}
        body={body}
        className="[&_p]:break-words"
        action={
          action ? (
            <Link href={action.href} className={buttonClasses({ variant: 'outline', size: 'md' })}>
              {action.label}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}

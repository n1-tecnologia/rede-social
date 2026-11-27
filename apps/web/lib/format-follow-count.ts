/**
 * A count as the counts row prints it: the full number in pt-BR ("1.234"), and compact notation from
 * 10 000 ("12 mil") so a count never outgrows its cell (UI-D-501, E06 long-text and overflow).
 *
 * Its own plain module (12.6 plan 08) so a server component (the admin's lone "Publicações" cell) can
 * call it: `SocialCountsBlock` is a client module and its exports are references on the server.
 * `SocialCountsBlock` re-exports it, so the shipped import path keeps working.
 */
export function formatFollowCount(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    notation: value >= 10_000 ? 'compact' : 'standard',
  }).format(value);
}

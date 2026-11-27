import { z } from 'zod';
import { apiFetch } from '@/lib/api';

/**
 * The BFF half of a video's poster frame (12.6, GRID-18, D-905).
 *
 * A profile grid tile draws `<img src="/v1/media/{assetId}/poster">`, a SAME-ORIGIN path, because an
 * `<img>` cannot carry an `Authorization` header and the access token lives in an HttpOnly cookie. This
 * handler turns that cookie into the Bearer the API verifies, calls `GET /v1/media/{assetId}/poster`
 * with `redirect: 'manual'` and hands the API's 302 to the browser, so the thumbnail comes straight
 * from the provider's image host (the CSP `img-src` already allows `https://*.mux.com`).
 *
 * The gate is the API's own, the same as playback: this route adds no authorization and leaks nothing
 * when the answer is a refusal. A 404 is passed through unchanged so the tile degrades to its ground
 * with the play chip. The Location carries a signed token, so it is only ever forwarded as a header:
 * never logged, never in a body.
 *
 * `Cache-Control` is the API's own `private, max-age=1500`, inside the token's hour and never shared.
 *
 * This static `poster` segment wins over the sibling `[variant]` route (Next routing precedence).
 */
export const dynamic = 'force-dynamic';

const assetIdSchema = z.uuid();

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ assetId: string }> },
): Promise<Response> {
  const { assetId } = await params;
  const id = assetIdSchema.safeParse(assetId);
  if (!id.success) {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  }

  let answer: Response;
  try {
    answer = await apiFetch(`/v1/media/${encodeURIComponent(id.data)}/poster`, {
      redirect: 'manual',
    });
  } catch (error) {
    console.error('media.poster_failed', { error: String(error) });
    return new Response(null, { status: 502, headers: { 'cache-control': 'no-store' } });
  }

  const location = answer.headers.get('location');
  if (answer.status === 302 && location) {
    return new Response(null, {
      status: 302,
      headers: {
        location,
        'cache-control': answer.headers.get('cache-control') ?? 'private, no-store',
      },
    });
  }

  return new Response(null, {
    status: answer.status >= 500 ? 502 : answer.status,
    headers: { 'cache-control': 'no-store' },
  });
}

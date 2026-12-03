'use client';

import { DashMotion } from '@rede-social/module-dashboard/ui';
import { useEffect, useState } from 'react';

/** The longest the motion waits for the browser to go idle (the cards are hidden until it starts). */
export const PANEL_MOTION_IDLE_CAP_MS = 2000;

/** Where `requestIdleCallback` does not exist (Safari): a short task instead. */
export const PANEL_MOTION_FALLBACK_MS = 200;

/** Runs `run` once the main thread is idle (capped); returns its cancel. */
function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: PANEL_MOTION_IDLE_CAP_MS });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(run, PANEL_MOTION_FALLBACK_MS);
  return () => clearTimeout(id);
}

/**
 * The owner panel's motion (`DashMotion`), started once the page has finished streaming AND React has
 * hydrated it (2026-12-03). In `/perfil`'s insights view the panel is right under the hero, so its
 * cards are in view at once; `DashMotion` marks a card `data-revealed` as soon as it is seen (it also
 * watches every node added later), and a card of a boundary streamed in its own `Suspense` is in the
 * DOM before React hydrates it, so a mark that early is an attribute mismatch React reports
 * (development only; the mark stays, nothing visible changes). Down at the bottom of `/perfil` the
 * cards were never in view that early.
 *
 * So the motion mounts after the document is parsed (every streamed boundary is in the DOM), one
 * frame, and then the first idle period: React hydrates the streamed boundaries in scheduled tasks
 * that keep the main thread busy, so the browser is idle only once they are done (capped at
 * `PANEL_MOTION_IDLE_CAP_MS`). A client navigation lands here with the document long parsed and
 * nothing to hydrate, so it starts almost at once. The cards wait hidden meanwhile (tokens.css), as
 * they always did until the motion's first pass.
 */
export function PanelMotion() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let frame = 0;
    let cancelIdle: (() => void) | undefined;
    const start = () => {
      frame = requestAnimationFrame(() => {
        cancelIdle = whenIdle(() => setReady(true));
      });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
    return () => {
      document.removeEventListener('DOMContentLoaded', start);
      cancelAnimationFrame(frame);
      cancelIdle?.();
    };
  }, []);

  return ready ? <DashMotion /> : null;
}

// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 2026-12-03 — the owner panel's motion starts once the page has finished streaming and React has
 * hydrated it: never while the document is still being parsed (a card streamed in its own `Suspense`
 * could be marked before React hydrated it), then one frame, then the first idle period (capped), or
 * a short task where the browser has no `requestIdleCallback`.
 */

vi.mock('@rede-social/module-dashboard/ui', () => ({
  DashMotion: () => <i data-dash-motion-marker="" />,
}));

const { PanelMotion, PANEL_MOTION_FALLBACK_MS, PANEL_MOTION_IDLE_CAP_MS } = await import(
  './PanelMotion'
);

type IdleCallback = (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void;

let readyState: DocumentReadyState;
/** The idle callbacks waiting for the browser to go idle, by id. */
let idle: Map<number, IdleCallback>;
let idleOptions: { timeout?: number } | undefined;
const goIdle = () => {
  const waiting = [...idle.values()];
  idle.clear();
  for (const run of waiting) run({ didTimeout: false, timeRemaining: () => 50 });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame'] });
  readyState = 'complete';
  vi.spyOn(document, 'readyState', 'get').mockImplementation(() => readyState);
  idle = new Map();
  idleOptions = undefined;
  let next = 0;
  vi.stubGlobal('requestIdleCallback', (run: IdleCallback, options?: { timeout?: number }) => {
    next += 1;
    idle.set(next, run);
    idleOptions = options;
    return next;
  });
  vi.stubGlobal('cancelIdleCallback', (id: number) => idle.delete(id));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const motion = () => document.querySelector('[data-dash-motion-marker]');

describe('PanelMotion', () => {
  it('a parsed document: the motion mounts after one frame and the first idle period, not before', async () => {
    render(<PanelMotion />);
    expect(motion()).toBeNull();
    await act(async () => {
      vi.advanceTimersToNextFrame();
      vi.runOnlyPendingTimers();
    });
    // The frame has passed, but React may still be hydrating: no motion until the browser is idle.
    expect(motion()).toBeNull();
    expect(idle.size).toBe(1);
    expect(idleOptions).toEqual({ timeout: PANEL_MOTION_IDLE_CAP_MS });
    await act(async () => {
      goIdle();
    });
    expect(motion()).not.toBeNull();
  });

  it('a document still streaming: nothing until DOMContentLoaded', async () => {
    readyState = 'loading';
    render(<PanelMotion />);
    await act(async () => {
      vi.advanceTimersToNextFrame();
      vi.runOnlyPendingTimers();
      goIdle();
    });
    expect(motion()).toBeNull();

    readyState = 'interactive';
    await act(async () => {
      document.dispatchEvent(new Event('DOMContentLoaded'));
      vi.advanceTimersToNextFrame();
      goIdle();
    });
    expect(motion()).not.toBeNull();
  });

  it('without requestIdleCallback (Safari): a short task after the frame', async () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    render(<PanelMotion />);
    await act(async () => {
      vi.advanceTimersToNextFrame();
      vi.advanceTimersByTime(PANEL_MOTION_FALLBACK_MS - 1);
    });
    expect(motion()).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(motion()).not.toBeNull();
  });

  it('leaving before the start cancels it, the frame and the idle wait alike', async () => {
    const early = render(<PanelMotion />);
    early.unmount();
    await act(async () => {
      vi.advanceTimersToNextFrame();
      goIdle();
    });
    expect(motion()).toBeNull();

    const waiting = render(<PanelMotion />);
    await act(async () => {
      vi.advanceTimersToNextFrame();
    });
    expect(idle.size).toBe(1);
    waiting.unmount();
    expect(idle.size).toBe(0);
  });
});

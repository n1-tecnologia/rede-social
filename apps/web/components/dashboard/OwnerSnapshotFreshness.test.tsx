// @vitest-environment happy-dom
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { DashboardT } from './format';
import { OwnerSnapshotFreshness } from './OwnerSnapshotFreshness';

/**
 * The owner areas' freshness line (quick 261203-l82, D6) on the REAL pt-BR catalog: the usual line
 * while the snapshot is fresh, a visible warning once its covered day ended more than 30 hours ago.
 */

afterEach(cleanup);

// A path join, not `new URL(…, import.meta.url)`: happy-dom replaces the global URL.
const catalogDir = join(dirname(fileURLToPath(import.meta.url)), '../../messages/pt-BR/');
const messages = loadMessages(catalogDir) as Record<string, unknown>;
const { createTranslator } = await import('next-intl');
const t = createTranslator({
  locale: 'pt-BR',
  messages,
  namespace: 'dashboard',
  // any: the untyped test translator stands in for the app's typed DashboardT (BandMembers.test).
} as never) as unknown as DashboardT;

const SP = 'America/Sao_Paulo';
/** 2026-10-18 12:00 in São Paulo. */
const NOW = Date.parse('2026-10-18T15:00:00Z');

function snapshot(day: string, builtAt: string, untilAt: string) {
  return {
    day,
    builtAt,
    windows: {
      day,
      from30: day,
      prev30From: day,
      from7: day,
      prev7From: day,
      from30At: untilAt,
      prev30At: untilAt,
      untilAt,
    },
  };
}

describe('OwnerSnapshotFreshness (D6)', () => {
  it('a snapshot of yesterday built today keeps the usual line, with no warning', () => {
    const { container } = render(
      <OwnerSnapshotFreshness
        t={t}
        snapshot={snapshot('2026-10-17', '2026-10-18T03:30:00Z', '2026-10-18T03:00:00Z')}
        timeZone={SP}
        nowMs={NOW}
      />,
    );
    const line = container.querySelector('[data-snapshot-freshness]');
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe('Números até ontem · atualizados hoje às 00:30');
    expect(container.querySelector('[data-snapshot-late]')).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('a snapshot whose covered day ended more than 30 hours ago turns into a warning', () => {
    const { container } = render(
      <OwnerSnapshotFreshness
        t={t}
        snapshot={snapshot('2026-10-16', '2026-10-17T03:30:00Z', '2026-10-17T03:00:00Z')}
        timeZone={SP}
        nowMs={NOW}
      />,
    );
    const line = container.querySelector('[data-snapshot-freshness]');
    expect(line).not.toBeNull();
    expect(line?.hasAttribute('data-snapshot-late')).toBe(true);
    expect(line?.getAttribute('role')).toBe('status');
    expect(line?.textContent).toContain('atrasada');
    expect(line?.textContent).toContain('16/10');
  });
});

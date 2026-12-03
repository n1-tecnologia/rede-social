import type { SnapshotMeta } from '@rede-social/module-dashboard/contracts';
import { freshnessText, lateFreshnessValues, snapshotLate } from '@/lib/dashboard-view';
import type { DashboardT } from './format';
import { SnapshotFreshness } from './SnapshotFreshness';

/**
 * The owner areas' freshness line (quick 261203-l82, D6): Visão geral, Membros, Conteúdo, Eventos,
 * Financeiro and Suporte render this one element. While the snapshot is fresh it is the usual line
 * (`freshnessText` + `report.freshness.today|past`); once the snapshot's covered day ended more than
 * 30 hours ago (`snapshotLate`) it turns into a visible warning that the daily update is late and the
 * numbers stop at that day (`report.freshness.late`). The member's own report keeps its plain line.
 * Server-safe: no hook, no client state.
 */
export function OwnerSnapshotFreshness({
  t,
  snapshot,
  timeZone,
  nowMs,
}: {
  t: DashboardT;
  snapshot: Pick<SnapshotMeta, 'day' | 'builtAt' | 'windows'>;
  timeZone: string;
  nowMs: number;
}) {
  if (snapshotLate(snapshot.windows.untilAt, nowMs)) {
    const values = lateFreshnessValues(snapshot, timeZone);
    return <SnapshotFreshness tone="late" text={t('report.freshness.late', { ...values })} />;
  }
  const freshness = freshnessText(snapshot, timeZone, nowMs);
  return (
    <SnapshotFreshness text={t(`report.freshness.${freshness.key}`, { ...freshness.values })} />
  );
}

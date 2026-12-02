import { REPORT_PERIODS } from '@smart-light/shared';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { Figure, Panel, PillGroup, SegmentBar, useNumber } from '../../../src/components/control';
import { Message } from '../../../src/components/ui';
import { useI18n } from '../../../src/i18n';
import { useCityReport } from '../../../src/lib/control-queries';
import { colors, spacing } from '../../../src/theme';

const SOURCES = ['IOT_ALERT', 'CITIZEN_COMPLAINT', 'INSPECTION', 'MANUAL'] as const;
const SOURCE_TONES = ['info', 'warning', 'success', 'neutral'] as const;

/** The municipality's numbers for a period: repairs, complaints, energy and poles. */
export default function ReportsScreen() {
  const { messages, format } = useI18n();
  const m = messages.control.reports;
  const o = messages.control.overview;
  const number = useNumber();
  const [days, setDays] = useState<number>(30);
  const report = useCityReport(days);
  const data = report.data;
  const work = data?.workOrders;

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl refreshing={report.isRefetching} onRefresh={() => void report.refetch()} />
      }
    >
      <PillGroup<number>
        label={m.period}
        value={days}
        onChange={setDays}
        options={REPORT_PERIODS.map((value) => ({
          value,
          label: value === 365 ? m.year : format(o.period, { days: value }),
        }))}
      />
      {report.error ? <Message text={messages.common.error} /> : null}
      {report.isPending ? <Text style={styles.muted}>{messages.common.loading}</Text> : null}

      {data && work ? (
        <>
          <Panel grid title={m.workOrders}>
            <Figure label={m.created} value={number(work.created)} />
            <Figure label={m.resolved} value={number(work.resolved)} />
            <Figure
              label={m.onTime}
              value={
                work.slaCompliance === null
                  ? '—'
                  : format(o.slaValue, { share: Math.round(work.slaCompliance * 100) })
              }
            />
            <Figure
              label={o.repairTime}
              value={
                work.averageRepairHours === null
                  ? '—'
                  : format(o.hours, { hours: number(work.averageRepairHours, 1) })
              }
            />
            <Figure label={m.openNow} value={number(work.openNow)} />
            <Figure label={m.overdueNow} value={number(work.overdueNow)} />
          </Panel>

          <Panel title={m.sources}>
            <SegmentBar
              label={m.sources}
              segments={SOURCES.map((key, index) => ({
                key,
                label: m.source[key],
                value: work.bySource[key],
                tone: SOURCE_TONES[index] ?? 'neutral',
              }))}
            />
          </Panel>

          <Panel grid title={m.complaints}>
            <Figure label={m.received} value={number(data.complaints.received)} />
            <Figure label={m.resolved} value={number(data.complaints.resolved)} />
          </Panel>

          <Panel grid title={m.energy}>
            <Figure
              label={o.energy}
              value={format(o.kwh, { value: number(data.energy.kWh, 1) })}
              hint={format(m.measured, { count: number(data.energy.controllersReporting) })}
            />
          </Panel>

          <Panel grid title={m.poles}>
            <Figure
              label={m.workingNow}
              value={`${number(data.poles.workingNow)} / ${number(data.poles.total)}`}
            />
            <Figure
              label={m.controllersOnline}
              value={`${number(data.poles.controllersOnline)} / ${number(data.poles.controllers)}`}
            />
          </Panel>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  muted: { fontSize: 14, color: colors.muted },
});

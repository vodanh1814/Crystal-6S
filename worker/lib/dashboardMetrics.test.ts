import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findFallbackMonth,
  isUnsubmittedCurrentWeek,
  computeDashboardWeeklyKpi,
  summarizeAreaComplianceTiers,
  type DashboardTrendPoint,
} from './dashboardMetrics.ts';

function makePoint(
  isoYear: number,
  isoWeek: number,
  avgScore: number | null,
  source: 'audited' | 'historical' | null = 'audited',
  month = '11'
): DashboardTrendPoint {
  return {
    week: `W${String(isoWeek).padStart(2, '0')}`,
    iso_year: isoYear,
    iso_week: isoWeek,
    avg_score: avgScore,
    source,
    month,
    target: 95,
  };
}

test('computeDashboardWeeklyKpi displays latest fallback-month audit (W49) instead of W48 when W51 is unsubmitted', () => {
  const trendData: DashboardTrendPoint[] = [
    makePoint(2026, 45, 92.07),
    makePoint(2026, 46, 91.07),
    makePoint(2026, 47, 92.73),
    makePoint(2026, 48, 91.8),
    makePoint(2026, 49, 97.13),
  ];

  const kpi = computeDashboardWeeklyKpi({
    trendData,
    currentWeek: { isoYear: 2026, isoWeek: 51 },
    isCurrentWeekSubmitted: false,
    isCustomMonthRequested: false,
    currentWeekSubmittedAvg: null,
  });

  assert.equal(kpi.latestCompletedWeek, 'W49');
  assert.equal(kpi.latestCompletedAvg, 97.13);
  assert.equal(kpi.prevWeekAvg, 91.8);
  assert.equal(kpi.weeklyDelta, 5.3);
});

test('computeDashboardWeeklyKpi computes delta against previous week when current week is submitted (never 0.0 self-delta)', () => {
  const trendData: DashboardTrendPoint[] = [
    makePoint(2026, 48, 91.8),
    makePoint(2026, 49, 97.13),
    makePoint(2026, 50, null, null, '12'),
    makePoint(2026, 51, 96.5, 'audited', '12'),
  ];

  const kpi = computeDashboardWeeklyKpi({
    trendData,
    currentWeek: { isoYear: 2026, isoWeek: 51 },
    isCurrentWeekSubmitted: true,
    isCustomMonthRequested: false,
    currentWeekSubmittedAvg: 96.5,
  });

  assert.equal(kpi.latestCompletedWeek, 'W51');
  assert.equal(kpi.latestCompletedAvg, 96.5);
  assert.equal(kpi.prevWeekAvg, 97.13);
  assert.equal(kpi.weeklyDelta, -0.6);
});

test('computeDashboardWeeklyKpi excludes unsubmitted current-week historical point and picks prior audited week', () => {
  const trendData: DashboardTrendPoint[] = [
    makePoint(2026, 49, 97.13),
    makePoint(2026, 50, 95.4, 'audited', '12'),
    makePoint(2026, 51, 94.0, 'historical', '12'),
  ];

  assert.equal(
    isUnsubmittedCurrentWeek(2026, 51, { isoYear: 2026, isoWeek: 51 }, false),
    true
  );

  const kpi = computeDashboardWeeklyKpi({
    trendData,
    currentWeek: { isoYear: 2026, isoWeek: 51 },
    isCurrentWeekSubmitted: false,
    isCustomMonthRequested: false,
    currentWeekSubmittedAvg: null,
  });

  assert.equal(kpi.latestCompletedWeek, 'W50');
  assert.equal(kpi.latestCompletedAvg, 95.4);
  assert.equal(kpi.prevWeekAvg, 97.13);
  assert.equal(kpi.weeklyDelta, -1.7);
});

test('computeDashboardWeeklyKpi keeps selected past month weeks isolated even when current week is submitted', () => {
  const trendData: DashboardTrendPoint[] = [
    makePoint(2026, 47, 92.73),
    makePoint(2026, 48, 91.8),
    makePoint(2026, 49, 97.13),
  ];

  const kpi = computeDashboardWeeklyKpi({
    trendData,
    currentWeek: { isoYear: 2026, isoWeek: 51 },
    isCurrentWeekSubmitted: true,
    isCustomMonthRequested: true,
    currentWeekSubmittedAvg: 98.0,
  });

  assert.equal(kpi.latestCompletedWeek, 'W49');
  assert.equal(kpi.latestCompletedAvg, 97.13);
  assert.equal(kpi.prevWeekAvg, 91.8);
  assert.equal(kpi.weeklyDelta, 5.3);
});

test('findFallbackMonth supports both same-year and cross-year January rollover', () => {
  // Same year: 2026-12 -> 2026-11
  assert.equal(
    findFallbackMonth(
      '2026-12',
      ['2026-12', '2026-11', '2026-10'],
      (ym) => ym === '2026-11' || ym === '2026-10'
    ),
    '2026-11'
  );

  // Cross-year January rollover: 2027-01 -> 2026-11 when 2026-12 is empty
  assert.equal(
    findFallbackMonth(
      '2027-01',
      ['2027-01', '2026-12', '2026-11', '2026-10'],
      (ym) => ym === '2026-11' || ym === '2026-10'
    ),
    '2026-11'
  );

  assert.equal(
    findFallbackMonth('2027-01', ['2027-01'], () => false),
    null
  );
});

test('summarizeAreaComplianceTiers counts Pass/Warning/Fail consistently with W49 area scores', () => {
  // Matches the 15 active areas in W49 (audit_id=6): 13 pass (>=95), 1 warning (90..94.9), 1 fail (<90)
  const w49Scores = [81, 100, 93, 96, 100, 100, 96, 96, 100, 100, 100, 99, 100, 98, 98];
  const tiers = summarizeAreaComplianceTiers(w49Scores, 15, 95, 90);

  assert.deepEqual(tiers, {
    auditedAreasCount: 15,
    passedAreasCount: 13,
    warningAreasCount: 1,
    failingAreasCount: 1,
    pendingAuditsCount: 0,
  });
});

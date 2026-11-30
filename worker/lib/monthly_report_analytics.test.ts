import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyAreaSummary,
  buildMonthlyComparisonSeries,
  computeDeltaAxisDomain,
  computePlantMonthlyAverages,
  computeScoreAxisDomain,
  getMonthLabel,
  pickTopBottomAreaIds,
  roundOneDecimal,
  type MonthlyMatrixRow,
} from '../../src/lib/monthlyReportAnalytics.ts';

const MONTHS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

test('getMonthLabel and roundOneDecimal format month codes and numbers accurately', () => {
  assert.equal(getMonthLabel('01'), 'Jan');
  assert.equal(getMonthLabel('2026-11'), 'Nov');
  assert.equal(getMonthLabel('12'), 'Dec');
  assert.equal(roundOneDecimal(1.24), 1.2);
  assert.equal(roundOneDecimal(-2.36), -2.4);
});

test('computePlantMonthlyAverages averages only valid numeric scores per month', () => {
  const matrix: MonthlyMatrixRow[] = [
    {
      area_id: 1,
      area_code: 'KNI',
      months: { '01': 94, '02': 96, '03': null },
    },
    {
      area_id: 2,
      area_code: 'DYE',
      months: { '01': 90, '02': null, '03': null },
    },
  ];

  const avgs = computePlantMonthlyAverages(matrix, ['01', '02', '03']);
  assert.equal(avgs['01'], 92);
  assert.equal(avgs['02'], 96);
  assert.equal(avgs['03'], null);
});

test('buildMonthlyAreaSummary computes consecutive deltas, skipped months, and gain/drop extremes', () => {
  const row: MonthlyMatrixRow = {
    area_id: 10,
    area_code: 'KNI',
    area_name: 'Knitting',
    year_avg: 94.5,
    months: {
      '01': 92.0,
      '02': 95.5,
      '03': null, // skipped month
      '04': 93.0, // compared against Feb (95.5) -> -2.5
      '05': 93.0, // zero delta
    },
    sources: {
      '01': 'historical',
      '02': 'historical',
      '04': 'audited',
      '05': 'audited',
    },
  };

  const summary = buildMonthlyAreaSummary(row, MONTHS_12, { '01': 93, '02': 94, '04': 94.5, '05': 95 });

  assert.equal(summary.areaId, 10);
  assert.equal(summary.areaCode, 'KNI');
  assert.equal(summary.areaName, 'Knitting');
  assert.equal(summary.scoredMonthsCount, 4);
  assert.equal(summary.latestMonth, '05');
  assert.equal(summary.latestLabel, 'May');
  assert.equal(summary.latestScore, 93.0);
  assert.equal(summary.latestDelta, 0);
  assert.equal(summary.latestPrevMonth, 'Apr');

  assert.deepEqual(summary.bestGain, {
    month: '02',
    label: 'Feb',
    delta: 3.5,
    prevMonth: 'Jan',
  });
  assert.deepEqual(summary.worstDrop, {
    month: '04',
    label: 'Apr',
    delta: -2.5,
    prevMonth: 'Feb',
  });

  const aprPoint = summary.points.find((p) => p.month === '04');
  assert.equal(aprPoint?.prevMonth, 'Feb');
  assert.equal(aprPoint?.prevScore, 95.5);
  assert.equal(aprPoint?.delta, -2.5);
  assert.equal(aprPoint?.source, 'audited');
});

test('buildMonthlyAreaSummary handles single-month and all-null areas gracefully', () => {
  const singleRow: MonthlyMatrixRow = {
    area_id: 11,
    area_code: 'WH',
    months: { '01': 96.2 },
    year_avg: 96.2,
  };
  const singleSummary = buildMonthlyAreaSummary(singleRow, ['01', '02']);
  assert.equal(singleSummary.scoredMonthsCount, 1);
  assert.equal(singleSummary.latestScore, 96.2);
  assert.equal(singleSummary.latestDelta, null);
  assert.equal(singleSummary.bestGain, null);
  assert.equal(singleSummary.worstDrop, null);

  const emptyRow: MonthlyMatrixRow = {
    area_id: 12,
    area_code: 'ADM',
    months: { '01': null, '02': null },
    year_avg: null,
  };
  const emptySummary = buildMonthlyAreaSummary(emptyRow, ['01', '02']);
  assert.equal(emptySummary.scoredMonthsCount, 0);
  assert.equal(emptySummary.latestScore, null);
  assert.equal(emptySummary.latestDelta, null);
});

test('computeScoreAxisDomain, computeDeltaAxisDomain, buildMonthlyComparisonSeries, and pickTopBottomAreaIds work accurately', () => {
  assert.deepEqual(computeScoreAxisDomain([93.5, 96.8], 95, 90), [85, 100]);
  assert.deepEqual(computeScoreAxisDomain([null, undefined]), [75, 100]);

  assert.deepEqual(computeDeltaAxisDomain([1.2, -3.4, null]), [-5, 5]);
  assert.deepEqual(computeDeltaAxisDomain([0.5, -0.2]), [-2, 2]);
  assert.deepEqual(computeDeltaAxisDomain([]), [-5, 5]);

  const matrix: MonthlyMatrixRow[] = [
    { area_id: 1, area_code: 'A1', year_avg: 97.5, months: { '01': 97, '02': 98 } },
    { area_id: 2, area_code: 'A2', year_avg: 89.0, months: { '01': 88, '02': 90 } },
    { area_id: 3, area_code: 'A3', year_avg: 95.0, months: { '01': 95, '02': 95 } },
    { area_id: 4, area_code: 'A4', year_avg: null, months: { '01': null, '02': null } },
  ];

  assert.deepEqual(pickTopBottomAreaIds(matrix, 'top', 2), [1, 3]);
  assert.deepEqual(pickTopBottomAreaIds(matrix, 'bottom', 2), [2, 3]);

  const series = buildMonthlyComparisonSeries(matrix, ['01', '02'], [1, 2], { '01': 93.33, '02': 94.33 });
  assert.equal(series.length, 2);
  assert.equal(series[0].label, 'Jan');
  assert.equal(series[0].area_1, 97);
  assert.equal(series[0].area_2, 88);
  assert.equal(series[0].plantAvg, 93.33);
});

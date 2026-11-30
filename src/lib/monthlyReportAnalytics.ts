/**
 * Pure analytical helpers for Monthly 5S Report charts and month-over-month deltas.
 * Kept self-contained so both Vite/tsc and Node `--experimental-strip-types` tests run cleanly.
 */

export type ScoreSource = 'audited' | 'historical' | null;

export interface MonthlyMatrixRow {
  area_id: number;
  area_code: string;
  area_name?: string;
  months: Record<string, number | null | undefined>;
  sources?: Record<string, ScoreSource | undefined>;
  year_avg?: number | null;
  passed?: boolean | null;
}

export interface MonthlyAreaPoint {
  month: string;
  label: string;
  score: number | null;
  prevScore: number | null;
  prevMonth: string | null;
  delta: number | null;
  source: ScoreSource;
  plantAvg: number | null;
}

export interface MonthlyDeltaExtreme {
  month: string;
  label: string;
  delta: number;
  prevMonth: string;
}

export interface MonthlyAreaSummary {
  areaId: number;
  areaCode: string;
  areaName: string;
  yearAvg: number | null;
  scoredMonthsCount: number;
  latestMonth: string | null;
  latestLabel: string | null;
  latestScore: number | null;
  latestDelta: number | null;
  latestPrevMonth: string | null;
  bestGain: MonthlyDeltaExtreme | null;
  worstDrop: MonthlyDeltaExtreme | null;
  points: MonthlyAreaPoint[];
}

const MONTH_SHORT_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function getMonthLabel(month: string): string {
  const parts = String(month).trim().split('-');
  const mNum = parseInt(parts[parts.length - 1], 10);
  if (!Number.isFinite(mNum) || mNum < 1 || mNum > 12) return String(month);
  return MONTH_SHORT_LABELS[mNum - 1];
}

function toFiniteScore(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Computes plant-wide average score per month across all areas with valid scores.
 */
export function computePlantMonthlyAverages(
  matrix: MonthlyMatrixRow[],
  months: string[]
): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  for (const m of months) {
    let sum = 0;
    let count = 0;
    for (const row of matrix) {
      const score = toFiniteScore(row.months?.[m]);
      if (score !== null) {
        sum += score;
        count += 1;
      }
    }
    result[m] = count > 0 ? Math.round((sum / count) * 100) / 100 : null;
  }
  return result;
}

/**
 * Builds chronological monthly score points, month-over-month deltas (against the
 * immediately preceding scored month), and summary extremes for one area.
 */
export function buildMonthlyAreaSummary(
  row: MonthlyMatrixRow,
  months: string[],
  plantAverages: Record<string, number | null> = {}
): MonthlyAreaSummary {
  const points: MonthlyAreaPoint[] = [];
  let lastScored: { month: string; label: string; score: number } | null = null;
  let scoredMonthsCount = 0;
  let bestGain: MonthlyDeltaExtreme | null = null;
  let worstDrop: MonthlyDeltaExtreme | null = null;

  for (const m of months) {
    const label = getMonthLabel(m);
    const score = toFiniteScore(row.months?.[m]);
    const source: ScoreSource = score !== null ? (row.sources?.[m] ?? null) : null;
    const plantAvg = toFiniteScore(plantAverages[m]);

    let prevScore: number | null = null;
    let prevMonth: string | null = null;
    let delta: number | null = null;

    if (score !== null) {
      scoredMonthsCount += 1;
      if (lastScored !== null) {
        prevScore = lastScored.score;
        prevMonth = lastScored.label;
        delta = roundOneDecimal(score - lastScored.score);

        if (delta > 0 && (bestGain === null || delta > bestGain.delta)) {
          bestGain = { month: m, label, delta, prevMonth: lastScored.label };
        }
        if (delta < 0 && (worstDrop === null || delta < worstDrop.delta)) {
          worstDrop = { month: m, label, delta, prevMonth: lastScored.label };
        }
      }
      lastScored = { month: m, label, score };
    }

    points.push({
      month: m,
      label,
      score,
      prevScore,
      prevMonth,
      delta,
      source,
      plantAvg,
    });
  }

  let latestPoint: MonthlyAreaPoint | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].score !== null) {
      latestPoint = points[i];
      break;
    }
  }

  return {
    areaId: row.area_id,
    areaCode: row.area_code,
    areaName: row.area_name || row.area_code,
    yearAvg: toFiniteScore(row.year_avg),
    scoredMonthsCount,
    latestMonth: latestPoint ? latestPoint.month : null,
    latestLabel: latestPoint ? latestPoint.label : null,
    latestScore: latestPoint ? latestPoint.score : null,
    latestDelta: latestPoint ? latestPoint.delta : null,
    latestPrevMonth: latestPoint ? latestPoint.prevMonth : null,
    bestGain,
    worstDrop,
    points,
  };
}

/**
 * Builds wide-format chart data for comparing multiple areas on a single LineChart.
 */
export function buildMonthlyComparisonSeries(
  matrix: MonthlyMatrixRow[],
  months: string[],
  areaIds: number[],
  plantAverages: Record<string, number | null> = {}
): Array<Record<string, string | number | null>> {
  const rowMap = new Map<number, MonthlyMatrixRow>();
  for (const r of matrix) {
    rowMap.set(r.area_id, r);
  }

  return months.map((m) => {
    const entry: Record<string, string | number | null> = {
      month: m,
      label: getMonthLabel(m),
      plantAvg: toFiniteScore(plantAverages[m]),
    };
    for (const id of areaIds) {
      const row = rowMap.get(id);
      entry[`area_${id}`] = row ? toFiniteScore(row.months?.[m]) : null;
    }
    return entry;
  });
}

/**
 * Computes a clean Y-axis domain [min, 100] that keeps target/warning reference lines
 * in view while exaggerating small movements around 85-100%.
 */
export function computeScoreAxisDomain(
  values: Array<number | null | undefined>,
  target?: number,
  warningTarget?: number
): [number, number] {
  const nums = values
    .map((v) => toFiniteScore(v))
    .filter((v): v is number => v !== null);

  if (nums.length === 0) {
    return [75, 100];
  }

  const allValues = [...nums];
  if (typeof target === 'number' && Number.isFinite(target)) allValues.push(target);
  if (typeof warningTarget === 'number' && Number.isFinite(warningTarget)) allValues.push(warningTarget);

  const minVal = Math.min(...allValues);
  const minBound = Math.max(0, Math.min(90, Math.floor((minVal - 3) / 5) * 5));
  return [minBound, 100];
}

/**
 * Computes a symmetric Y-axis domain [-bound, +bound] for month-over-month delta bars.
 */
export function computeDeltaAxisDomain(
  deltas: Array<number | null | undefined>
): [number, number] {
  const absValues = deltas
    .map((v) => toFiniteScore(v))
    .filter((v): v is number => v !== null)
    .map((v) => Math.abs(v));

  if (absValues.length === 0) {
    return [-5, 5];
  }

  const maxAbs = Math.max(...absValues);
  const bound = Math.max(2, Math.ceil(maxAbs + 1));
  return [-bound, bound];
}

/**
 * Picks top or bottom N area IDs ranked by `year_avg` (ties broken by `area_id`).
 */
export function pickTopBottomAreaIds(
  matrix: MonthlyMatrixRow[],
  kind: 'top' | 'bottom',
  limit = 3
): number[] {
  const scored = matrix
    .map((row) => ({ id: row.area_id, avg: toFiniteScore(row.year_avg) }))
    .filter((item): item is { id: number; avg: number } => item.avg !== null);

  scored.sort((a, b) => {
    if (kind === 'top') {
      if (b.avg !== a.avg) return b.avg - a.avg;
    } else {
      if (a.avg !== b.avg) return a.avg - b.avg;
    }
    return a.id - b.id;
  });

  return scored.slice(0, Math.max(0, limit)).map((item) => item.id);
}

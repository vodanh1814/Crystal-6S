/**
 * Pure Dashboard KPI, smart month fallback, and compliance-tier helpers.
 * Self-contained inside worker/ to respect tsconfig.worker.json boundaries.
 */

export interface DashboardTrendPoint {
  week: string;
  iso_year: number;
  iso_week: number;
  avg_score: number | null;
  source: 'audited' | 'historical' | null;
  month: string;
  target: number;
}

/**
 * Finds the most recent YYYY-MM strictly before `currentMonth` that has data,
 * supporting both intra-year and cross-year (e.g. Jan -> prior Dec) fallbacks.
 */
export function findFallbackMonth(
  currentMonth: string,
  availableMonths: readonly string[],
  hasDataForMonth: (ym: string) => boolean
): string | null {
  const sorted = [...availableMonths]
    .filter((m) => /^\d{4}-\d{2}$/.test(m) && m < currentMonth)
    .sort((a, b) => b.localeCompare(a));

  for (const ym of sorted) {
    if (hasDataForMonth(ym)) {
      return ym;
    }
  }
  return null;
}

/**
 * Identifies the current week when its audit has not been submitted yet,
 * so unsubmitted/historical-imputed current-week points are excluded from completed KPIs.
 */
export function isUnsubmittedCurrentWeek(
  isoYear: number,
  isoWeek: number,
  currentWeek: { isoYear: number; isoWeek: number },
  isCurrentWeekSubmitted: boolean
): boolean {
  return !isCurrentWeekSubmitted && isoYear === currentWeek.isoYear && isoWeek === currentWeek.isoWeek;
}

/**
 * Computes the Dashboard KPI Card 1 values (latest completed week, score, previous week score, and delta).
 * Avoids mistakenly dropping the last point of a fallback month (e.g. W49) and avoids
 * self-subtracting `latestCompletedPoint` when the current week is submitted.
 */
export function computeDashboardWeeklyKpi(params: {
  trendData: readonly DashboardTrendPoint[];
  currentWeek: { isoYear: number; isoWeek: number };
  isCurrentWeekSubmitted: boolean;
  isCustomMonthRequested: boolean;
  currentWeekSubmittedAvg: number | null;
}): {
  latestCompletedWeek: string | null;
  latestCompletedAvg: number | null;
  prevWeekAvg: number | null;
  weeklyDelta: number | null;
  latestCompletedPoint: DashboardTrendPoint | null;
  prevCompletedPoint: DashboardTrendPoint | null;
} {
  const {
    trendData,
    currentWeek,
    isCurrentWeekSubmitted,
    isCustomMonthRequested,
    currentWeekSubmittedAvg,
  } = params;

  const completedPoints = trendData.filter(
    (p) =>
      p.avg_score !== null &&
      !isUnsubmittedCurrentWeek(p.iso_year, p.iso_week, currentWeek, isCurrentWeekSubmitted)
  );

  const latestCompletedPoint =
    completedPoints.length > 0 ? completedPoints[completedPoints.length - 1] : null;
  const prevCompletedPoint =
    completedPoints.length > 1 ? completedPoints[completedPoints.length - 2] : null;

  const useCurrentWeekDirect =
    !isCustomMonthRequested && isCurrentWeekSubmitted && currentWeekSubmittedAvg !== null;

  const latestIsCurrentWeek = Boolean(
    latestCompletedPoint &&
      latestCompletedPoint.iso_year === currentWeek.isoYear &&
      latestCompletedPoint.iso_week === currentWeek.isoWeek
  );

  const latestCompletedWeek = useCurrentWeekDirect
    ? `W${String(currentWeek.isoWeek).padStart(2, '0')}`
    : latestCompletedPoint
    ? latestCompletedPoint.week
    : null;

  const latestCompletedAvg = useCurrentWeekDirect
    ? currentWeekSubmittedAvg
    : latestCompletedPoint
    ? latestCompletedPoint.avg_score
    : null;

  const prevPoint = useCurrentWeekDirect
    ? latestIsCurrentWeek
      ? prevCompletedPoint
      : latestCompletedPoint
    : prevCompletedPoint;

  const prevWeekAvg = prevPoint ? prevPoint.avg_score : null;

  const weeklyDelta =
    latestCompletedAvg !== null && prevWeekAvg !== null
      ? Number((latestCompletedAvg - prevWeekAvg).toFixed(1))
      : null;

  return {
    latestCompletedWeek,
    latestCompletedAvg,
    prevWeekAvg,
    weeklyDelta,
    latestCompletedPoint,
    prevCompletedPoint,
  };
}

/**
 * Summarizes Pass / Warning / Fail / Pending counts across all active areas
 * using the same effective area scores rendered on the area cards.
 */
export function summarizeAreaComplianceTiers(
  scores: readonly (number | null | undefined)[],
  totalAreas: number,
  target: number,
  warningTarget: number
): {
  auditedAreasCount: number;
  passedAreasCount: number;
  warningAreasCount: number;
  failingAreasCount: number;
  pendingAuditsCount: number;
} {
  const validScores = scores.filter((s): s is number => typeof s === 'number' && !Number.isNaN(s));
  const auditedAreasCount = validScores.length;
  const passedAreasCount = validScores.filter((s) => s >= target).length;
  const warningAreasCount = validScores.filter((s) => s >= warningTarget && s < target).length;
  const failingAreasCount = validScores.filter((s) => s < warningTarget).length;
  const pendingAuditsCount = Math.max(0, totalAreas - auditedAreasCount);

  return {
    auditedAreasCount,
    passedAreasCount,
    warningAreasCount,
    failingAreasCount,
    pendingAuditsCount,
  };
}

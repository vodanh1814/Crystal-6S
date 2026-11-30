import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  TrendingUp,
  LayoutGrid,
  GitCompare,
  ChevronDown,
  ChevronUp,
  BarChart3,
} from 'lucide-react';
import { formatScore, formatDelta } from '../../lib/format';
import {
  buildMonthlyAreaSummary,
  buildMonthlyComparisonSeries,
  computeDeltaAxisDomain,
  computePlantMonthlyAverages,
  computeScoreAxisDomain,
  pickTopBottomAreaIds,
  type MonthlyAreaPoint,
  type MonthlyMatrixRow,
} from '../../lib/monthlyReportAnalytics';
import type { TranslationKey } from '../../i18n/context';

export type MonthlyChartMode = 'detail' | 'grid' | 'compare';

export interface MonthlyAreaTrendChartProps {
  year: number;
  months: string[];
  matrix: MonthlyMatrixRow[];
  target: number;
  warningTarget: number;
  selectedAreaId: number | null;
  onSelectArea: (areaId: number) => void;
  isLight: boolean;
  lang: 'vi' | 'en';
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const COMPARE_MAX_AREAS = 6;

const COMPARE_PALETTE_LIGHT = [
  '#0284c7',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#e11d48',
  '#0d9488',
];

const COMPARE_PALETTE_DARK = [
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#c084fc',
  '#fb7185',
  '#2dd4bf',
];

function getTierColor(
  score: number | null | undefined,
  target: number,
  warningTarget: number,
  isLight: boolean
): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return isLight ? '#64748b' : '#94a3b8';
  }
  if (score >= target) return isLight ? '#059669' : '#10b981';
  if (score >= warningTarget) return isLight ? '#d97706' : '#f59e0b';
  return isLight ? '#e11d48' : '#f43f5e';
}

function renderAreaMiniSparkline(
  points: MonthlyAreaPoint[],
  target: number,
  strokeColor: string,
  isLight: boolean
) {
  const scored = points.filter((p) => p.score !== null);
  if (scored.length === 0) {
    return (
      <div className="h-10 flex items-center justify-center text-[10px] text-[var(--app-text-muted)] font-mono-kpi">
        —
      </div>
    );
  }

  const values = scored.map((p) => p.score as number);
  const minVal = Math.min(...values, target - 5, 80);
  const maxVal = 100;
  const span = Math.max(5, maxVal - minVal);
  const w = 180;
  const h = 38;
  const padX = 6;
  const padY = 5;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  const targetY = padY + usableH - ((target - minVal) / span) * usableH;

  const coords: Array<{ x: number; y: number; score: number }> = [];
  points.forEach((pt, idx) => {
    if (pt.score === null) return;
    const x = points.length > 1 ? padX + (idx / (points.length - 1)) * usableW : w / 2;
    const y = padY + usableH - ((pt.score - minVal) / span) * usableH;
    coords.push({ x, y, score: pt.score });
  });

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-10 overflow-visible"
      aria-hidden="true"
    >
      <line
        x1={padX}
        y1={targetY}
        x2={w - padX}
        y2={targetY}
        stroke={isLight ? 'rgba(5, 150, 105, 0.35)' : 'rgba(16, 185, 129, 0.35)'}
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      {coords.length >= 2 && (
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePts}
        />
      )}
      {coords.map((c, idx) => (
        <circle
          key={idx}
          cx={c.x}
          cy={c.y}
          r={idx === coords.length - 1 ? 3 : 1.7}
          fill={strokeColor}
          opacity={idx === coords.length - 1 ? 1 : 0.75}
        />
      ))}
      {last && coords.length === 1 && (
        <circle cx={last.x} cy={last.y} r="3.2" fill={strokeColor} />
      )}
    </svg>
  );
}

export const MonthlyAreaTrendChart: React.FC<MonthlyAreaTrendChartProps> = ({
  year,
  months,
  matrix,
  target,
  warningTarget,
  selectedAreaId,
  onSelectArea,
  isLight,
  lang,
  t,
}) => {
  const selectId = useId();
  const [expanded, setExpanded] = useState(true);
  const [mode, setMode] = useState<MonthlyChartMode>('detail');
  const [showPlantAvg, setShowPlantAvg] = useState(true);
  const [compareAreaIds, setCompareAreaIds] = useState<number[]>([]);

  const plantAverages = useMemo(
    () => computePlantMonthlyAverages(matrix, months),
    [matrix, months]
  );

  const areaSummaries = useMemo(
    () => matrix.map((row) => buildMonthlyAreaSummary(row, months, plantAverages)),
    [matrix, months, plantAverages]
  );

  // Initialize compare selection with top 3 areas (or first 3 areas) when matrix loads
  useEffect(() => {
    if (matrix.length === 0) {
      setCompareAreaIds([]);
      return;
    }
    const validSet = new Set(matrix.map((r) => r.area_id));
    setCompareAreaIds((prev) => {
      const retained = prev.filter((id) => validSet.has(id));
      if (retained.length > 0) return retained;
      const topIds = pickTopBottomAreaIds(matrix, 'top', 3);
      return topIds.length > 0 ? topIds : matrix.slice(0, 3).map((r) => r.area_id);
    });
  }, [matrix]);

  const activeSummary = useMemo(() => {
    if (areaSummaries.length === 0) return null;
    if (selectedAreaId !== null) {
      const found = areaSummaries.find((s) => s.areaId === selectedAreaId);
      if (found) return found;
    }
    return areaSummaries.find((s) => s.scoredMonthsCount > 0) || areaSummaries[0];
  }, [areaSummaries, selectedAreaId]);

  const anyMonthlyData = useMemo(
    () => areaSummaries.some((s) => s.scoredMonthsCount > 0),
    [areaSummaries]
  );

  const detailScoreDomain = useMemo(() => {
    if (!activeSummary) return [75, 100] as [number, number];
    const vals: Array<number | null> = activeSummary.points.map((p) => p.score);
    if (showPlantAvg) {
      activeSummary.points.forEach((p) => vals.push(p.plantAvg));
    }
    return computeScoreAxisDomain(vals, target, warningTarget);
  }, [activeSummary, showPlantAvg, target, warningTarget]);

  const detailDeltaDomain = useMemo(() => {
    if (!activeSummary) return [-5, 5] as [number, number];
    return computeDeltaAxisDomain(activeSummary.points.map((p) => p.delta));
  }, [activeSummary]);

  const hasDeltaPoints = useMemo(
    () => Boolean(activeSummary?.points.some((p) => p.delta !== null)),
    [activeSummary]
  );

  const compareSeries = useMemo(
    () => buildMonthlyComparisonSeries(matrix, months, compareAreaIds, plantAverages),
    [matrix, months, compareAreaIds, plantAverages]
  );

  const compareScoreDomain = useMemo(() => {
    const vals: Array<number | null> = [];
    for (const pt of compareSeries) {
      for (const id of compareAreaIds) {
        const v = pt[`area_${id}`];
        if (typeof v === 'number') vals.push(v);
      }
      if (showPlantAvg && typeof pt.plantAvg === 'number') {
        vals.push(pt.plantAvg);
      }
    }
    return computeScoreAxisDomain(vals, target, warningTarget);
  }, [compareSeries, compareAreaIds, showPlantAvg, target, warningTarget]);

  const palette = isLight ? COMPARE_PALETTE_LIGHT : COMPARE_PALETTE_DARK;
  const gridStroke = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.14)';
  const axisTickColor = isLight ? '#475569' : '#94a3b8';
  const passHex = isLight ? '#059669' : '#10b981';
  const warnHex = isLight ? '#d97706' : '#f59e0b';
  const failHex = isLight ? '#e11d48' : '#f43f5e';
  const lineHex = isLight ? '#0284c7' : '#38bdf8';
  const plantAvgHex = isLight ? '#64748b' : '#94a3b8';

  const tooltipBoxStyle: React.CSSProperties = {
    backgroundColor: isLight ? '#ffffff' : '#0f172a',
    border: `1px solid ${isLight ? '#cbd5e1' : 'rgba(148, 163, 184, 0.28)'}`,
    borderRadius: '10px',
    padding: '8px 10px',
    fontSize: '11px',
    color: isLight ? '#0f172a' : '#f8fafc',
    boxShadow: '0 10px 25px -8px rgba(2, 6, 23, 0.35)',
  };

  const toggleCompareArea = (areaId: number) => {
    setCompareAreaIds((prev) => {
      if (prev.includes(areaId)) {
        return prev.filter((id) => id !== areaId);
      }
      if (prev.length >= COMPARE_MAX_AREAS) {
        return [...prev.slice(1), areaId];
      }
      return [...prev, areaId];
    });
  };

  const renderDetailTooltip = (props: any) => {
    const { active, payload } = props || {};
    if (!active || !Array.isArray(payload) || payload.length === 0) return null;
    const pt = payload[0]?.payload as MonthlyAreaPoint | undefined;
    if (!pt) return null;

    const srcLabel =
      pt.source === 'audited'
        ? t('source_audited')
        : pt.source === 'historical'
        ? t('source_historical')
        : null;

    return (
      <div style={tooltipBoxStyle} className="space-y-1 min-w-[160px]">
        <div className="flex items-center justify-between gap-3 font-bold border-b border-[var(--app-border)] pb-1">
          <span>
            {pt.label} {year}
          </span>
          {srcLabel && (
            <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-500">
              {srcLabel}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 font-mono-kpi">
          <span className="text-[var(--app-text-muted)]">{activeSummary?.areaCode}:</span>
          <span className="font-black">
            {pt.score !== null ? formatScore(pt.score, lang) : '—'}
          </span>
        </div>
        {pt.delta !== null && (
          <div className="flex items-center justify-between gap-3 font-mono-kpi">
            <span className="text-[var(--app-text-muted)]">
              {pt.prevMonth ? t('chart_vs_month', { month: pt.prevMonth }) : ''}:
            </span>
            <span
              className={`font-black ${
                pt.delta > 0
                  ? 'text-emerald-500'
                  : pt.delta < 0
                  ? 'text-rose-500'
                  : 'text-[var(--app-text-muted)]'
              }`}
            >
              {formatDelta(pt.delta, lang)}
            </span>
          </div>
        )}
        {showPlantAvg && pt.plantAvg !== null && (
          <div className="flex items-center justify-between gap-3 font-mono-kpi text-[10px]">
            <span className="text-[var(--app-text-muted)]">{t('chart_plant_avg_label')}:</span>
            <span className="font-semibold">{formatScore(pt.plantAvg, lang)}</span>
          </div>
        )}
      </div>
    );
  };

  const renderCompareTooltip = (props: any) => {
    const { active, payload, label } = props || {};
    if (!active || !Array.isArray(payload) || payload.length === 0) return null;
    const validEntries = payload.filter(
      (item: any) => item.value !== null && item.value !== undefined
    );
    if (validEntries.length === 0) return null;

    return (
      <div style={tooltipBoxStyle} className="space-y-1 min-w-[170px]">
        <div className="font-bold border-b border-[var(--app-border)] pb-1">
          {label} {year}
        </div>
        {validEntries.map((entry: any) => (
          <div
            key={entry.dataKey}
            className="flex items-center justify-between gap-3 font-mono-kpi"
          >
            <span className="flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              <span className="font-semibold">{entry.name}</span>
            </span>
            <span className="font-black">{formatScore(Number(entry.value), lang)}</span>
          </div>
        ))}
      </div>
    );
  };

  if (matrix.length === 0) {
    return null;
  }

  return (
    <section className="surface-card p-3.5 sm:p-4 space-y-3.5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--app-border)] pb-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-[var(--app-accent-soft)] text-[var(--app-accent)] shrink-0">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider truncate">
              {t('monthly_trend_chart_title', { year })}
            </h2>
            <p className="text-[11px] text-[var(--app-text-muted)]">
              {t('monthly_trend_chart_subtitle')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-xl surface-muted p-1">
            <button
              type="button"
              aria-pressed={mode === 'detail'}
              onClick={() => {
                setMode('detail');
                setExpanded(true);
              }}
              className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'detail'
                  ? 'bg-sky-500 text-slate-950 shadow-2xs'
                  : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{t('chart_mode_detail')}</span>
            </button>

            <button
              type="button"
              aria-pressed={mode === 'grid'}
              onClick={() => {
                setMode('grid');
                setExpanded(true);
              }}
              className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'grid'
                  ? 'bg-sky-500 text-slate-950 shadow-2xs'
                  : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{t('chart_mode_grid')}</span>
            </button>

            <button
              type="button"
              aria-pressed={mode === 'compare'}
              onClick={() => {
                setMode('compare');
                setExpanded(true);
              }}
              className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'compare'
                  ? 'bg-sky-500 text-slate-950 shadow-2xs'
                  : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>{t('chart_mode_compare')}</span>
            </button>
          </div>

          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl surface-muted text-xs font-bold hover:border-[var(--app-accent)] transition-colors cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('chart_toggle_hide')}</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('chart_toggle_show')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && !anyMonthlyData && (
        <div className="py-10 text-center text-xs font-semibold text-[var(--app-text-muted)] surface-muted rounded-2xl">
          {t('chart_no_monthly_data', { year })}
        </div>
      )}

      {/* MODE 1: AREA DETAIL (SYNCHRONIZED SCORE LINE + DELTA BAR) */}
      {expanded && anyMonthlyData && mode === 'detail' && activeSummary && (
        <div className="space-y-3.5">
          {/* Area Selector Controls */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <label
                htmlFor={selectId}
                className="text-xs font-bold text-[var(--app-text-muted)] whitespace-nowrap"
              >
                {t('chart_select_area')}:
              </label>
              <select
                id={selectId}
                value={activeSummary.areaId}
                onChange={(e) => onSelectArea(Number(e.target.value))}
                className="surface-muted px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-[var(--app-accent)] min-w-[160px]"
              >
                {areaSummaries.map((s) => (
                  <option key={s.areaId} value={s.areaId}>
                    {s.areaCode}
                    {s.areaName !== s.areaCode ? ` — ${s.areaName}` : ''}
                    {s.yearAvg !== null ? ` (${formatScore(s.yearAvg, lang)})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={showPlantAvg}
                onClick={() => setShowPlantAvg((prev) => !prev)}
                className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  showPlantAvg
                    ? 'bg-sky-500/15 text-[var(--app-accent)] border-[var(--app-border-strong)]'
                    : 'surface-muted text-[var(--app-text-muted)]'
                }`}
              >
                {t('chart_show_plant_avg')}
              </button>
            </div>
          </div>

          {/* Scrollable Quick Area Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {areaSummaries.map((s) => {
              const isSelected = s.areaId === activeSummary.areaId;
              const delta = s.latestDelta;
              return (
                <button
                  key={s.areaId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectArea(s.areaId)}
                  className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono-kpi border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-2xs'
                      : 'surface-muted text-[var(--app-text)] hover:border-[var(--app-accent)]'
                  }`}
                >
                  <span>{s.areaCode}</span>
                  {delta !== null && (
                    <span
                      className={`text-[10px] font-black ${
                        isSelected
                          ? 'text-slate-900'
                          : delta > 0
                          ? 'text-emerald-500'
                          : delta < 0
                          ? 'text-rose-500'
                          : 'text-[var(--app-text-muted)]'
                      }`}
                    >
                      {delta > 0 ? `▲+${delta}` : delta < 0 ? `▼${delta}` : '0'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 4 Summary Stat Tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="surface-muted p-2.5 rounded-xl flex flex-col justify-between gap-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--app-text-muted)]">
                {t('chart_stat_year_avg')}
              </span>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="text-lg font-black font-mono-kpi"
                  style={{
                    color: getTierColor(activeSummary.yearAvg, target, warningTarget, isLight),
                  }}
                >
                  {formatScore(activeSummary.yearAvg, lang)}
                </span>
                <span className="text-[10px] text-[var(--app-text-muted)] font-mono-kpi">
                  {t('chart_months_recorded', { n: activeSummary.scoredMonthsCount })}
                </span>
              </div>
            </div>

            <div className="surface-muted p-2.5 rounded-xl flex flex-col justify-between gap-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--app-text-muted)]">
                {t('chart_stat_latest_month')}
                {activeSummary.latestLabel ? ` (${activeSummary.latestLabel})` : ''}
              </span>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="text-lg font-black font-mono-kpi"
                  style={{
                    color: getTierColor(
                      activeSummary.latestScore,
                      target,
                      warningTarget,
                      isLight
                    ),
                  }}
                >
                  {formatScore(activeSummary.latestScore, lang)}
                </span>
                {activeSummary.latestDelta !== null && (
                  <span
                    className={`text-xs font-black font-mono-kpi ${
                      activeSummary.latestDelta >= 0 ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {formatDelta(activeSummary.latestDelta, lang)}
                  </span>
                )}
              </div>
            </div>

            <div className="surface-muted p-2.5 rounded-xl flex flex-col justify-between gap-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--app-text-muted)]">
                {t('chart_stat_best_gain')}
              </span>
              {activeSummary.bestGain ? (
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-black font-mono-kpi text-emerald-500">
                    {formatDelta(activeSummary.bestGain.delta, lang)}
                  </span>
                  <span className="text-[10px] text-[var(--app-text-muted)] font-mono-kpi">
                    {activeSummary.bestGain.prevMonth} → {activeSummary.bestGain.label}
                  </span>
                </div>
              ) : (
                <span className="text-sm font-bold text-[var(--app-text-muted)]">—</span>
              )}
            </div>

            <div className="surface-muted p-2.5 rounded-xl flex flex-col justify-between gap-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--app-text-muted)]">
                {t('chart_stat_worst_drop')}
              </span>
              {activeSummary.worstDrop ? (
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-black font-mono-kpi text-rose-500">
                    {formatDelta(activeSummary.worstDrop.delta, lang)}
                  </span>
                  <span className="text-[10px] text-[var(--app-text-muted)] font-mono-kpi">
                    {activeSummary.worstDrop.prevMonth} → {activeSummary.worstDrop.label}
                  </span>
                </div>
              ) : (
                <span className="text-sm font-bold text-[var(--app-text-muted)]">—</span>
              )}
            </div>
          </div>

          {/* Synchronized Score Line + MoM Delta Bar Charts */}
          <figure className="space-y-3">
            <figcaption className="sr-only">
              {`${activeSummary.areaName} (${year}) — ${t('chart_score_by_month')} & ${t('chart_delta_by_month')}`}
            </figcaption>

            {/* Score Trend LineChart */}
            <div className="surface-muted p-3 rounded-2xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                <span>
                  {t('chart_score_by_month')} —{' '}
                  <span className="text-[var(--app-accent)]">{activeSummary.areaName}</span>
                </span>
                <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono-kpi">
                  <span className="inline-flex items-center gap-1 text-emerald-500">
                    <span className="w-3 border-t-2 border-dashed border-emerald-500 inline-block" />
                    ≥{target}%
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-500">
                    <span className="w-3 border-t-2 border-dashed border-amber-500 inline-block" />
                    ≥{warningTarget}%
                  </span>
                  {showPlantAvg && (
                    <span className="inline-flex items-center gap-1 text-[var(--app-text-muted)]">
                      <span className="w-3 border-t-2 border-dashed border-slate-400 inline-block" />
                      {t('chart_plant_avg_label')}
                    </span>
                  )}
                </div>
              </div>

              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={activeSummary.points}
                    syncId="monthly-area-sync"
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: axisTickColor, fontSize: 11 }}
                      axisLine={{ stroke: gridStroke }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={detailScoreDomain}
                      tick={{ fill: axisTickColor, fontSize: 11 }}
                      tickFormatter={(v) => `${v}%`}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={renderDetailTooltip} />
                    <ReferenceLine
                      y={target}
                      stroke={passHex}
                      strokeDasharray="4 3"
                      strokeWidth={1.3}
                    />
                    <ReferenceLine
                      y={warningTarget}
                      stroke={warnHex}
                      strokeDasharray="2 3"
                      strokeWidth={1.1}
                    />
                    {showPlantAvg && (
                      <Line
                        type="monotone"
                        dataKey="plantAvg"
                        name={t('chart_plant_avg_label')}
                        stroke={plantAvgHex}
                        strokeWidth={1.6}
                        strokeDasharray="4 4"
                        dot={false}
                        connectNulls
                      />
                    )}
                    <Line
                      type="monotone"
                      dataKey="score"
                      name={activeSummary.areaCode}
                      stroke={lineHex}
                      strokeWidth={2.6}
                      connectNulls
                      dot={(dotProps: any) => {
                        const { cx, cy, payload, index } = dotProps;
                        if (
                          cx === undefined ||
                          cy === undefined ||
                          payload?.score === null ||
                          payload?.score === undefined
                        ) {
                          return <g key={`empty-${index}`} />;
                        }
                        const dotColor = getTierColor(
                          payload.score,
                          target,
                          warningTarget,
                          isLight
                        );
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={4}
                            fill={dotColor}
                            stroke={isLight ? '#ffffff' : '#0f172a'}
                            strokeWidth={1.5}
                          />
                        );
                      }}
                      activeDot={{ r: 6, fill: lineHex }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Month-over-Month Increase / Decrease BarChart */}
            <div className="surface-muted p-3 rounded-2xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                <span>{t('chart_delta_by_month')}</span>
                <div className="flex items-center gap-3 text-[10px] font-mono-kpi">
                  <span className="text-emerald-500">▲ +{t('trend_improved')}</span>
                  <span className="text-rose-500">▼ -{t('trend_declined')}</span>
                </div>
              </div>

              {hasDeltaPoints ? (
                <div className="h-[155px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={activeSummary.points}
                      syncId="monthly-area-sync"
                      margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: axisTickColor, fontSize: 11 }}
                        axisLine={{ stroke: gridStroke }}
                        tickLine={false}
                      />
                      <YAxis
                        domain={detailDeltaDomain}
                        tick={{ fill: axisTickColor, fontSize: 11 }}
                        tickFormatter={(v) => (v > 0 ? `+${v}%` : `${v}%`)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip content={renderDetailTooltip} />
                      <ReferenceLine y={0} stroke={axisTickColor} strokeWidth={1.2} />
                      <Bar dataKey="delta" maxBarSize={28} radius={[4, 4, 4, 4]}>
                        {activeSummary.points.map((pt, idx) => {
                          const fill =
                            pt.delta === null
                              ? 'transparent'
                              : pt.delta > 0
                              ? passHex
                              : pt.delta < 0
                              ? failHex
                              : axisTickColor;
                          return <Cell key={`cell-${idx}`} fill={fill} />;
                        })}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[96px] flex items-center justify-center text-xs text-[var(--app-text-muted)]">
                  {t('chart_no_delta_data')}
                </div>
              )}
            </div>
          </figure>
        </div>
      )}

      {/* MODE 2: ALL AREAS SMALL-MULTIPLES GRID */}
      {expanded && anyMonthlyData && mode === 'grid' && (
        <div className="space-y-2.5">
          <p className="text-[11px] text-[var(--app-text-muted)]">
            {t('chart_click_card_hint')}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {areaSummaries.map((s) => {
              const isSelected = s.areaId === activeSummary?.areaId;
              const strokeHex = getTierColor(s.yearAvg, target, warningTarget, isLight);

              return (
                <button
                  key={s.areaId}
                  type="button"
                  onClick={() => {
                    onSelectArea(s.areaId);
                    setMode('detail');
                  }}
                  className={`surface-muted p-3 rounded-xl text-left flex flex-col justify-between gap-2 border transition-all cursor-pointer hover:border-[var(--app-accent)] ${
                    isSelected
                      ? 'border-[var(--app-accent)] ring-1 ring-[var(--app-accent)]'
                      : 'border-[var(--app-border)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-black font-mono-kpi truncate">
                        {s.areaCode}
                      </div>
                      {s.areaName !== s.areaCode && (
                        <div className="text-[11px] text-[var(--app-text-muted)] truncate">
                          {s.areaName}
                        </div>
                      )}
                    </div>
                    <span
                      className="text-sm font-black font-mono-kpi shrink-0"
                      style={{ color: strokeHex }}
                    >
                      {formatScore(s.yearAvg, lang)}
                    </span>
                  </div>

                  {renderAreaMiniSparkline(s.points, target, strokeHex, isLight)}

                  <div className="flex items-center justify-between text-[10px] font-mono-kpi border-t border-[var(--app-border)] pt-1.5">
                    <span className="text-[var(--app-text-muted)]">
                      {s.latestLabel
                        ? `${s.latestLabel}: ${formatScore(s.latestScore, lang)}`
                        : t('noData')}
                    </span>
                    {s.latestDelta !== null ? (
                      <span
                        className={`font-black ${
                          s.latestDelta > 0
                            ? 'text-emerald-500'
                            : s.latestDelta < 0
                            ? 'text-rose-500'
                            : 'text-[var(--app-text-muted)]'
                        }`}
                      >
                        {formatDelta(s.latestDelta, lang)}
                      </span>
                    ) : (
                      <span className="text-[var(--app-text-muted)]">—</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* MODE 3: MULTI-AREA COMPARISON */}
      {expanded && anyMonthlyData && mode === 'compare' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--app-text-muted)]">
              {t('chart_compare_limit_hint', {
                max: COMPARE_MAX_AREAS,
                count: compareAreaIds.length,
              })}
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCompareAreaIds(pickTopBottomAreaIds(matrix, 'top', 3))}
                className="min-h-[28px] px-2.5 py-1 rounded-lg surface-muted text-[11px] font-bold hover:border-[var(--app-accent)] cursor-pointer"
              >
                {t('chart_quick_top3')}
              </button>
              <button
                type="button"
                onClick={() => setCompareAreaIds(pickTopBottomAreaIds(matrix, 'bottom', 3))}
                className="min-h-[28px] px-2.5 py-1 rounded-lg surface-muted text-[11px] font-bold hover:border-[var(--app-accent)] cursor-pointer"
              >
                {t('chart_quick_bottom3')}
              </button>
              <button
                type="button"
                onClick={() => setCompareAreaIds([])}
                className="min-h-[28px] px-2.5 py-1 rounded-lg surface-muted text-[11px] font-bold hover:border-[var(--app-accent)] cursor-pointer"
              >
                {t('chart_quick_clear')}
              </button>
              <button
                type="button"
                aria-pressed={showPlantAvg}
                onClick={() => setShowPlantAvg((prev) => !prev)}
                className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  showPlantAvg
                    ? 'bg-sky-500/15 text-[var(--app-accent)] border-[var(--app-border-strong)]'
                    : 'surface-muted text-[var(--app-text-muted)]'
                }`}
              >
                {t('chart_show_plant_avg')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {areaSummaries.map((s) => {
              const idx = compareAreaIds.indexOf(s.areaId);
              const isSelected = idx !== -1;
              const color = isSelected ? palette[idx % palette.length] : undefined;
              return (
                <button
                  key={s.areaId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggleCompareArea(s.areaId)}
                  className={`min-h-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono-kpi border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--app-surface-elevated)] border-[var(--app-border-strong)] shadow-2xs'
                      : 'surface-muted text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
                  }`}
                >
                  {isSelected && (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                  )}
                  <span>{s.areaCode}</span>
                </button>
              );
            })}
          </div>

          <figure className="surface-muted p-3 rounded-2xl">
            <figcaption className="sr-only">
              {`${t('monthly_trend_chart_title', { year })} — ${t('chart_mode_compare')}`}
            </figcaption>
            <div className="h-[270px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={compareSeries}
                  margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={{ stroke: gridStroke }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={compareScoreDomain}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    tickFormatter={(v) => `${v}%`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={renderCompareTooltip} />
                  <ReferenceLine
                    y={target}
                    stroke={passHex}
                    strokeDasharray="4 3"
                    strokeWidth={1.3}
                  />
                  <ReferenceLine
                    y={warningTarget}
                    stroke={warnHex}
                    strokeDasharray="2 3"
                    strokeWidth={1.1}
                  />
                  {showPlantAvg && (
                    <Line
                      type="monotone"
                      dataKey="plantAvg"
                      name={t('chart_plant_avg_label')}
                      stroke={plantAvgHex}
                      strokeWidth={1.8}
                      strokeDasharray="4 4"
                      dot={false}
                      connectNulls
                    />
                  )}
                  {compareAreaIds.map((areaId, idx) => {
                    const summary = areaSummaries.find((s) => s.areaId === areaId);
                    const color = palette[idx % palette.length];
                    return (
                      <Line
                        key={areaId}
                        type="monotone"
                        dataKey={`area_${areaId}`}
                        name={summary?.areaCode || String(areaId)}
                        stroke={color}
                        strokeWidth={2.3}
                        dot={{ r: 3, fill: color }}
                        activeDot={{ r: 5, fill: color }}
                        connectNulls
                      />
                    );
                  })}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </figure>
        </div>
      )}
    </section>
  );
};

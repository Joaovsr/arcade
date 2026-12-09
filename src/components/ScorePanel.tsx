import { useEffect, useRef, useState } from 'react';
import type { CalloutEvent, GameStats } from '../engine/types';

interface ScorePanelProps {
  readonly stats: GameStats;
  readonly callout: CalloutEvent | null;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');
const ROLL_DURATION_MS = 220;
const CALLOUT_VISIBLE_MS = 1450;

export function ScorePanel({ stats, callout }: ScorePanelProps) {
  const [displayedScore, setDisplayedScore] = useState(stats.score);
  const displayedRef = useRef(stats.score);
  const [visibleCallout, setVisibleCallout] = useState<CalloutEvent | null>(null);

  useEffect(() => {
    const target = stats.score;
    const startValue = displayedRef.current;

    if (target === startValue) {
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || target < startValue) {
      displayedRef.current = target;
      setDisplayedScore(target);
      return;
    }

    let frameId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / ROLL_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const nextValue = Math.round(startValue + (target - startValue) * eased);
      displayedRef.current = nextValue;
      setDisplayedScore(nextValue);

      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      }
    };

    frameId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameId);
  }, [stats.score]);

  useEffect(() => {
    if (!callout) {
      setVisibleCallout(null);
      return;
    }

    setVisibleCallout(callout);
    const timer = window.setTimeout(() => {
      setVisibleCallout((current) => (current?.id === callout.id ? null : current));
    }, CALLOUT_VISIBLE_MS);

    return () => window.clearTimeout(timer);
  }, [callout]);

  return (
    <section className="panel score-panel" aria-label="Pontuação">
      <div className="score-primary-block">
        <h2 className="panel-title">Pontuação</h2>
        <div className="score-value">{numberFormatter.format(displayedScore)}</div>
        {visibleCallout && (
          <div
            key={visibleCallout.id}
            className="callout-badge"
            data-accent={visibleCallout.accent}
            aria-live="polite"
          >
            <span>{visibleCallout.label}</span>
            {visibleCallout.points > 0 && (
              <span className="callout-points">+{numberFormatter.format(visibleCallout.points)}</span>
            )}
          </div>
        )}
      </div>

      <div className="score-divider" />

      <div className="score-grid">
        <div className="metric-item">
          <span className="metric-label">Nível</span>
          <span className="metric-value metric-value-accent">
            {numberFormatter.format(stats.level)}
          </span>
        </div>

        <div className="metric-item">
          <span className="metric-label">Linhas</span>
          <span className="metric-value">{numberFormatter.format(stats.lines)}</span>
        </div>
      </div>

      {(stats.combo > 0 || stats.backToBack) && (
        <div className="status-pills">
          {stats.combo > 0 && (
            <span className="status-pill status-pill-combo">Combo ×{stats.combo}</span>
          )}
          {stats.backToBack && <span className="status-pill status-pill-b2b">B2B</span>}
        </div>
      )}
    </section>
  );
}

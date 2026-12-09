import type { GameStats } from '../engine/types';

interface LevelProgressProps {
  readonly stats: GameStats;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');

function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function LevelProgress({ stats }: LevelProgressProps) {
  const ratio =
    stats.linesPerLevel > 0
      ? Math.min(100, Math.max(0, (stats.linesIntoLevel / stats.linesPerLevel) * 100))
      : 0;
  const bestDisplay = Math.max(stats.bestScore, stats.score);
  const isBeatingBest = stats.score > 0 && stats.score >= stats.bestScore;

  return (
    <section className="panel" aria-label="Recorde e progresso da partida">
      <div className="metric-item">
        <span className="panel-title">Recorde</span>
        <span className={isBeatingBest ? 'record-value metric-value-accent' : 'record-value'}>
          {numberFormatter.format(bestDisplay)}
        </span>
      </div>

      <div className="score-divider" />

      <div className="score-grid">
        <div className="metric-item">
          <span className="metric-label">Tempo</span>
          <span className="metric-value">{formatElapsed(stats.elapsedMs)}</span>
        </div>
        <div className="metric-item">
          <span className="metric-label">Peças</span>
          <span className="metric-value">{numberFormatter.format(stats.piecesPlaced)}</span>
        </div>
      </div>

      <div className="score-divider" />

      <div className="panel-header">
        <h2 className="panel-title">Próx. nível</h2>
        <span className="level-fraction">
          {stats.linesIntoLevel}/{stats.linesPerLevel}
        </span>
      </div>

      <div
        className="progress-track"
        role="progressbar"
        aria-label="Linhas para o próximo nível"
        aria-valuenow={stats.linesIntoLevel}
        aria-valuemin={0}
        aria-valuemax={stats.linesPerLevel}
      >
        <div className="progress-fill" style={{ width: `${ratio}%` }} />
      </div>
    </section>
  );
}

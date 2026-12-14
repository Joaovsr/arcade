import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { AiLogPanel } from '../../components/AiLogPanel';
import { GameHeader } from '../../components/GameHeader';
import { PlayIcon, TrophyIcon } from '../../components/Icons';
import type { GamePhase } from '../../engine/types';
import { CanvasStage } from '../../platform/CanvasStage';
import { isTextInputFocused, triggerHaptic, type GameScreenProps } from '../../platform/gameScreen';
import { mapGamePhaseToRemote } from '../../platform/remoteClient';
import { getGameMeta } from '../registry';
import { Fusion } from './Fusion';
import { Orbit } from './Orbit';
import { Rally } from './Rally';
import { useArcadeAi } from './useArcadeAi';

const games = {
  pong: {
    Engine: Rally, secondary: 'CPU', action: 'Sacar',
    guide: 'Marque 9 pontos. Mova a raquete ao rebater para dar efeito. O portal dourado dobra o valor da jogada.',
  },
  '2048': {
    Engine: Fusion, secondary: 'Jogadas', action: 'Deslizar',
    guide: 'Deslize para unir números iguais até formar 2048. Fusões em jogadas seguidas multiplicam seus pontos.',
  },
  invaders: {
    Engine: Orbit, secondary: 'Vidas', action: 'Disparar',
    guide: 'Elimine os drones e desvie dos pulsos rosa. Segure para disparar. Os escudos voltam a cada onda.',
  },
};
const format = new Intl.NumberFormat('pt-BR').format;
const directions = {
  left: ['←', 'Esquerda'], up: ['↑', 'Cima'], down: ['↓', 'Baixo'], right: ['→', 'Direita'],
} as const;
type Direction = keyof typeof directions;
const keys: Record<string, Direction> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
};

function controls() {
  return { axis: 0, target: null as number | null, fire: false, tap: false };
}

export default function ArcadeScreen(props: GameScreenProps & { gameId: keyof typeof games }) {
  const { gameId, audioRef, highScore, remoteHost, onPlayingChange, settingsOpen, aiPanelOpen } = props;
  const meta = getGameMeta(gameId);
  const rules = games[gameId];
  const [game, setGame] = useState(() => new rules.Engine());
  const [phase, setPhase] = useState<GamePhase>({ kind: 'menu' });
  const [, redraw] = useState(0);
  const input = useRef(controls());
  const swipe = useRef({ x: 0, y: 0 });
  const ai = useArcadeAi();
  const enabled = ai.snapshot.config.enabled;
  const playing = phase.kind === 'playing';
  const manual = playing && !enabled && !settingsOpen;
  const { score, level, secondary } = game;
  const docked = game.id === 'pong' && game.docked;
  const stats = { score, level, secondaryLabel: rules.secondary, secondaryValue: secondary };
  const metrics = [['Pontos', score], [meta.levelLabel ?? 'Nível', level], [rules.secondary, secondary],
    ...(game.id === '2048' ? [['Próxima', game.next], ['Combo', game.combo]] as const : []),
  ] as const;
  const record = Math.max(highScore.bestScore, score);

  function start(restart = false) {
    props.onUnlockAudio();
    if (!restart && phase.kind === 'paused') {
      setPhase({ kind: 'playing' });
      return;
    }
    if (playing && !restart) return;
    ai.reset();
    input.current = controls();
    if (phase.kind !== 'menu') setGame(new rules.Engine());
    setPhase({ kind: 'playing' });
    audioRef.current?.playCue('start');
  }

  function pause() {
    if (playing) {
      input.current = controls();
      ai.reset();
      setPhase({ kind: 'paused' });
    } else if (phase.kind === 'paused') start();
    else if (phase.kind === 'confirm_restart') setPhase({ kind: phase.returnTo });
  }

  function move(dir: Direction) {
    if (!manual) return;
    ai.manual();
    if (game.id === '2048') game.move(dir);
    else if (dir === 'left' || dir === 'right') {
      input.current.target = null;
      input.current.axis = dir === 'left' ? -1 : 1;
    }
  }

  function fire(hold: boolean) {
    if (!manual) return;
    ai.manual();
    input.current.tap = true;
    input.current.fire = hold;
  }

  useEffect(() => {
    onPlayingChange(playing);
    return () => onPlayingChange(false);
  }, [playing, onPlayingChange]);

  useEffect(() => {
    const persist = props.onPersistHighScore;
    return () => persist(game.id, game.score, game.level, game.secondary);
  }, [game, props.onPersistHighScore]);

  useEffect(() => {
    if (settingsOpen && playing) pause();
  }, [settingsOpen, playing]);

  useEffect(() => {
    remoteHost.publishState({
      view: gameId, phase: mapGamePhaseToRemote(phase.kind), score, level,
      secondaryLabel: rules.secondary, secondaryValue: secondary,
      aiEnabled: enabled, ballDocked: docked,
    });
  }, [remoteHost, gameId, phase.kind, score, level, secondary, enabled, docked]);

  useEffect(() => {
    function suspend() { if (playing) pause(); }
    function visibility() { if (document.hidden) suspend(); }
    function down(event: KeyboardEvent) {
      if (settingsOpen || isTextInputFocused() || event.altKey || event.ctrlKey || event.metaKey) return;
      const code = event.code;
      if (code === 'Escape' || code === props.settings.keyBindings.pause) {
        if (!event.repeat) pause();
        return;
      }
      if ((code === 'Space' || code === 'Enter') && event.target instanceof HTMLButtonElement) return;
      if (code === 'Space' || code === 'Enter') {
        event.preventDefault();
        if (event.repeat) return;
        if (!playing) start();
        else fire(true);
      } else if (keys[code] && manual) {
        event.preventDefault();
        if (!event.repeat) move(keys[code]);
      }
    }
    function up({ code }: KeyboardEvent) {
      if (code === 'Space' || code === 'Enter') input.current.fire = false;
      if (keys[code] === (input.current.axis < 0 ? 'left' : 'right')) input.current.axis = 0;
    }
    const off = remoteHost.onCommand(command => {
      if (settingsOpen) return;
      if (command.kind === 'system') {
        if (command.action === 'pause') pause();
        if (command.action === 'start') start();
        if (command.action === 'restart') start(true);
      } else if (manual) {
        ai.manual();
        if (command.kind === 'snake-dir' && game.id === '2048') move(command.direction);
        if (command.kind === 'breakout-axis') {
          input.current.axis = command.axis;
          input.current.target = null;
        }
        if (command.kind === 'breakout-paddle') input.current.target = command.normX * 360;
        if (command.kind === 'breakout-launch') fire(false);
      }
    });
    const disconnect = remoteHost.onAllControllersDisconnected(suspend);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', suspend);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      off();
      disconnect();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', suspend);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [game, phase, enabled, settingsOpen, remoteHost, props.settings.keyBindings]);

  function frame(ctx: CanvasRenderingContext2D, cell: number, ms: number) {
    if (playing && !settingsOpen) {
      const pilot = ai.step(game);
      const pad = input.current;
      if (!pilot.waiting && game.id !== '2048') {
        game.update(ms / 1000, pad.axis, pilot.target ?? pad.target, pilot.target !== null || pad.fire || pad.tap);
        pad.tap = false;
      }
      if (game.ended) {
        ai.reset();
        setPhase({ kind: 'gameover', isNewRecord: game.score > highScore.bestScore });
        props.onPersistHighScore(game.id, game.score, game.level, game.secondary);
        audioRef.current?.playCue(game.won ? 'levelUp' : 'gameOver');
      } else if (game.score !== score || game.level !== level || game.secondary !== secondary ||
          (game.id === 'pong' && game.docked !== docked)) {
        const scored = game.score > score;
        audioRef.current?.playCue(scored ? 'clear' : game.id === '2048' ? 'move' : 'impact');
        if (scored || (game.id === 'invaders' && game.secondary < secondary)) {
          triggerHaptic(props.settings.vibration, 16);
          remoteHost.sendHaptic(16);
        }
        redraw(n => n + 1);
      }
    }
    ctx.save();
    ctx.scale(cell / 30, cell / 30);
    if (game.id === '2048') game.draw(ctx, props.reducedMotion);
    else game.draw(ctx);
    ctx.restore();
  }

  function point(event: PointerEvent) {
    if (!manual || !(event.target instanceof HTMLCanvasElement)) return;
    if (!event.isPrimary) return;
    if (event.type === 'pointerdown') {
      event.target.setPointerCapture(event.pointerId);
      swipe.current = { x: event.clientX, y: event.clientY };
      if (game.id !== '2048') fire(true);
    }
    if (game.id === '2048') {
      if (event.type !== 'pointerup') return;
      const dx = event.clientX - swipe.current.x;
      const dy = event.clientY - swipe.current.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) >= 16) {
        move(Math.abs(dx) > Math.abs(dy) ? dx < 0 ? 'left' : 'right' : dy < 0 ? 'up' : 'down');
      }
    } else {
      ai.manual();
      if (event.type === 'pointerup') input.current.fire = false;
      const rect = event.target.getBoundingClientRect();
      input.current.target = (event.clientX - rect.left) * 360 / rect.width;
    }
  }

  const over = phase.kind === 'gameover';
  const confirm = phase.kind === 'confirm_restart';
  const overlay = playing ? (
    docked && !enabled && <div className="breakout-launch-hint">Saque com toque ou Espaço</div>
  ) : (
    <div className="game-overlay">
      <section className="overlay-card" aria-live="polite">
        {over && phase.isNewRecord && <div className="record-badge"><TrophyIcon /> Novo recorde</div>}
        <h2 className="overlay-title">
          {over ? game.won ? 'Vitória!' : 'Fim de jogo' : confirm ? 'Reiniciar partida?' :
            phase.kind === 'paused' ? 'Pausa' : meta.name}
        </h2>
        {over ? (
          <div className="gameover-grid">
            {[metrics[0], metrics[1], metrics[2], ['Recorde', record] as const].map(([name, value]) => (
              <div className="gameover-stat" key={name}>
                <span className="gameover-stat-label">{name}</span>
                <strong className="gameover-stat-value">{format(value)}</strong>
              </div>
            ))}
          </div>
        ) : <p className="overlay-subtitle">{confirm ? 'A partida atual será encerrada.' : rules.guide}</p>}
        <div className="overlay-actions">
          <button type="button" className="btn btn-primary" onClick={() => start()}>
            <PlayIcon size={14} />
            {over ? 'Jogar novamente' : confirm ? 'Reiniciar' : phase.kind === 'paused' ? 'Continuar' : 'Jogar'}
          </button>
          {phase.kind === 'paused' && <button className="btn btn-secondary"
            onClick={() => setPhase({ kind: 'confirm_restart', returnTo: 'paused' })}>Reiniciar</button>}
          {confirm && <button className="btn btn-secondary" onClick={pause}>Cancelar</button>}
        </div>
      </section>
    </div>
  );

  return (
    <div className="app-shell arcade-shell">
      <GameHeader {...props} activeGame={gameId} phase={phase} stats={stats}
        aiEnabled={enabled} aiStatus={ai.snapshot.status} onTogglePause={pause} />
      <div className="mobile-hud-strip">
        <div className="mobile-hud-stats">
          {metrics.map(([name, value]) => (
            <div className="mobile-hud-metric" key={name}>
              <span className="mobile-hud-label">{name}</span>
              <span className="mobile-hud-value">{format(value)}</span>
            </div>
          ))}
        </div>
      </div>
      <main className="stage-main stage-main-snake" data-ai-open={aiPanelOpen}>
        <aside className="stage-col stage-col-left">
          <section className="panel">
            <span className="panel-title">Recorde pessoal</span>
            <strong className="record-value"><TrophyIcon /> {format(record)}</strong>
            <div className="score-divider" />
            <span className="panel-title">Como jogar</span>
            <p className="overlay-subtitle">{gameId === '2048' ? 'Use as setas ou WASD.' :
              'Mova com ← → ou arraste no tabuleiro.'} {rules.guide}</p>
          </section>
        </aside>
        <section className="stage-col stage-col-center" aria-label={meta.name}
          onPointerDown={point} onPointerMove={point} onPointerUp={point}
          onPointerCancel={() => { input.current = controls(); }}>
          <CanvasStage cols={meta.boardCols} rows={meta.boardRows} ariaLabel={meta.name}
            onFrame={frame} overlay={overlay} />
        </section>
        <aside className="stage-col stage-col-right">
          <section className="panel score-panel">
            <h2 className="panel-title">Pontuação</h2>
            <div className="score-value tabular">{format(score)}</div>
            <div className="score-divider" />
            <div className="score-grid">
              {metrics.slice(1).map(([name, value]) => (
                <div className="metric-item" key={name}>
                  <span className="metric-label">{name}</span>
                  <strong className="metric-value">{format(value)}</strong>
                </div>
              ))}
            </div>
          </section>
        </aside>
        {aiPanelOpen && <aside className="stage-col stage-col-ai ai-panel-drawer">
          <AiLogPanel gameId={gameId} snapshot={ai.snapshot} onClose={props.onCloseAiPanel}
            onToggleEnabled={() => {
              if (!enabled) start();
              input.current = controls();
              ai.reset({ enabled: !enabled });
            }}
            onTriggerSingleMove={() => { start(); input.current = controls(); ai.single(); }}
            onChangeConfig={ai.reset} onClearLogs={ai.clear} onRefreshLmStudio={ai.refresh} />
        </aside>}
      </main>
      {aiPanelOpen && <div className="ai-drawer-scrim" onClick={props.onCloseAiPanel} aria-hidden="true" />}
      <footer className="keyboard-hints">
        <span className="hint-item"><kbd className="kbd">Setas</kbd> ou <kbd className="kbd">WASD</kbd> Mover</span>
        {game.id !== '2048' && <span className="hint-item"><kbd className="kbd">Espaço</kbd> {rules.action}</span>}
        <span className="hint-item"><kbd className="kbd">Esc</kbd> Pausar</span>
      </footer>
      <div className="mobile-touch-tray">
        <div className="arcade-buttons">
          {(game.id === '2048' ? (['left', 'up', 'down', 'right'] as const) : (['left', 'right'] as const)).map(dir =>
            <button key={dir} type="button" aria-label={directions[dir][1]} className="btn btn-secondary" disabled={!manual}
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(dir); }}
              onLostPointerCapture={() => { input.current.axis = 0; }}
              onClick={e => {
                if (e.detail) return;
                if (game.id === '2048') move(dir);
                else {
                  ai.manual();
                  input.current.target = game.x + (dir === 'left' ? -36 : 36);
                }
              }}>{directions[dir][0]}</button>)}
          {game.id !== '2048' && <button className="btn btn-primary" disabled={!manual}
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); fire(true); }}
            onLostPointerCapture={() => { input.current.fire = false; }}
            onClick={e => { if (!e.detail) fire(false); }}>{rules.action}</button>}
        </div>
      </div>
    </div>
  );
}

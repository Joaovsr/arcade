import { useEffect, useId, useMemo, useState } from 'react';
import type { GameId } from '../platform/types';
import {
  DECISIONS_MODEL,
  GEMINI_DECISIONS_MODEL,
  OPENAI_MODEL_PRESETS,
  type AiConfig,
  type AiGoal,
  type AiLogEntry,
  type AiLogStatus,
  type AiProvider,
  type AiReasoningEffort,
  type AiRuntimeStatus,
  type AiSnapshot,
  type CandidateMove,
} from '../ai/types';
import { getPieceCells, PIECE_PALETTE } from '../engine/tetrominoes';
import type { GameAction } from '../engine/types';
import {
  BotIcon,
  CloseIcon,
  PauseIcon,
  PlayIcon,
  StepForwardIcon,
  TerminalIcon,
  TrashIcon,
} from './Icons';

export interface AiLogPanelProps {
  readonly gameId?: GameId;
  readonly snapshot: AiSnapshot;
  readonly onToggleEnabled: () => void;
  readonly onTriggerSingleMove: () => void;
  readonly onClearLogs: () => void;
  readonly onChangeConfig: (patch: Partial<AiConfig>) => void;
  readonly onRefreshLmStudio: (baseUrl?: string) => void;
  readonly onClose: () => void;
}

const CUSTOM_MODEL_VALUE = '__custom__';

const PROVIDER_OPTIONS: readonly {
  readonly value: AiProvider;
  readonly label: string;
  readonly title: string;
}[] = [
  { value: 'decisions', label: 'Decisions', title: `OpenAI Decisions (${DECISIONS_MODEL})` },
  { value: 'gemini', label: 'Gemini', title: `Gemini Decisions (${GEMINI_DECISIONS_MODEL})` },
  { value: 'responses', label: 'Responses', title: 'OpenAI Responses API' },
  { value: 'lmstudio', label: 'LM Studio', title: 'LM Studio local' },
  { value: 'local', label: 'Local', title: 'Heurística local no navegador' },
];

const EFFORT_OPTIONS: readonly { readonly value: AiReasoningEffort; readonly label: string }[] = [
  { value: 'minimal', label: 'Mínimo' },
  { value: 'low', label: 'Baixo' },
  { value: 'medium', label: 'Médio' },
];

const RUNTIME_STATUS_LABEL: Readonly<Record<AiRuntimeStatus, string>> = {
  idle: 'Pronto',
  thinking: 'Pensando',
  executing: 'Executando',
  error: 'Erro',
};

const LOG_STATUS_LABEL: Readonly<Record<AiLogStatus, string>> = {
  thinking: 'PENSANDO',
  executing: 'EXECUTANDO',
  done: 'OK',
  stale: 'ATRASOU',
  error: 'ERRO',
};

const GOAL_LABEL: Readonly<Record<AiGoal, string>> = {
  clear: 'CLEAR',
  setup_tetris: 'TETRIS',
  stack: 'STACK',
  survive: 'SURVIVE',
};

const SNAKE_GOAL_LABEL: Readonly<Record<AiGoal, string>> = {
  clear: 'MAÇÃ',
  setup_tetris: 'ROTA',
  stack: 'ESPAÇO',
  survive: 'FUGA',
};

const BREAKOUT_GOAL_LABEL: Readonly<Record<AiGoal, string>> = {
  clear: 'TIJOLO',
  setup_tetris: 'TÚNEL',
  stack: 'ÂNGULO',
  survive: 'DEFESA',
};

const ARCADE_GOAL_LABEL: Readonly<Record<AiGoal, string>> = {
  clear: 'PONTUAR',
  setup_tetris: 'PREPARAR',
  stack: 'ORGANIZAR',
  survive: 'DEFESA',
};

const ACTION_SYMBOLS: Readonly<Record<GameAction, string>> = {
  hold: 'Hold',
  rotateCW: '↻',
  rotateCCW: '↺',
  moveLeft: '←',
  moveRight: '→',
  softDrop: '↓',
  hardDrop: '⬇',
  pause: '⏸',
};

const intFormatter = new Intl.NumberFormat('pt-BR');

function isPresetModel(model: string): boolean {
  return OPENAI_MODEL_PRESETS.some((preset) => preset === model);
}

function formatTokens(total: number): string {
  if (total >= 100_000) {
    return `${(total / 1000).toFixed(0)}k`;
  }
  if (total >= 10_000) {
    return `${(total / 1000).toFixed(1)}k`;
  }
  return intFormatter.format(total);
}

function getDisplayColumn(piece: CandidateMove['piece'], rotation: CandidateMove['rotation'], targetX: number): number {
  const cells = getPieceCells(piece, rotation);
  let minX = cells[0]?.x ?? 0;
  for (const cell of cells) {
    if (cell.x < minX) {
      minX = cell.x;
    }
  }
  return targetX + minX + 1;
}

function formatLatency(entry: AiLogEntry, now: number): string {
  if (entry.status === 'thinking') {
    const elapsed = Math.max(0, Math.round(now - entry.startedAt));
    return `${elapsed} ms`;
  }
  if (entry.latencyMs !== null) {
    return `${Math.round(entry.latencyMs)} ms`;
  }
  return '—';
}

export function AiLogPanel({
  gameId = 'tetris',
  snapshot,
  onToggleEnabled,
  onTriggerSingleMove,
  onClearLogs,
  onChangeConfig,
  onRefreshLmStudio,
  onClose,
}: AiLogPanelProps) {
  const {
    config,
    status,
    serverConfigured,
    geminiConfigured = false,
    geminiDecisionsModel = GEMINI_DECISIONS_MODEL,
    lmStudioOnline,
    lmStudioModels,
    lmStudioModelDetails = [],
    logs,
    totalTokens,
    avgLatencyMs,
    completedMoves,
    staleTurns,
  } = snapshot;

  const modelSelectId = useId();
  const modelInputId = useId();
  const lmUrlId = useId();
  const lmModelSelectId = useId();
  const lmModelInputId = useId();
  const realTimeId = useId();
  const speedId = useId();

  const [modelDraft, setModelDraft] = useState(config.model);
  const [lmUrlDraft, setLmUrlDraft] = useState(config.lmStudioUrl);
  const [lmModelDraft, setLmModelDraft] = useState(config.lmStudioModel);
  const [now, setNow] = useState(() => performance.now());

  useEffect(() => {
    setModelDraft(config.model);
  }, [config.model]);

  useEffect(() => {
    setLmUrlDraft(config.lmStudioUrl);
  }, [config.lmStudioUrl]);

  useEffect(() => {
    setLmModelDraft(config.lmStudioModel);
  }, [config.lmStudioModel]);

  const hasThinkingEntry = logs.some((entry) => entry.status === 'thinking');

  useEffect(() => {
    if (!hasThinkingEntry) {
      return;
    }
    setNow(performance.now());
    const intervalId = window.setInterval(() => {
      setNow(performance.now());
    }, 50);
    return () => window.clearInterval(intervalId);
  }, [hasThinkingEntry]);

  const orderedLogs = useMemo(() => {
    if (logs.length <= 1) {
      return logs;
    }
    return [...logs].sort((a, b) => b.id - a.id);
  }, [logs]);

  const selectValue = isPresetModel(config.model) ? config.model : CUSTOM_MODEL_VALUE;
  const totalTokenCount = totalTokens.input + totalTokens.output;
  const isBusy = status === 'thinking' || status === 'executing';

  const handleModelSelectChange = (value: string) => {
    if (value === CUSTOM_MODEL_VALUE) {
      return;
    }
    setModelDraft(value);
    onChangeConfig({ model: value });
  };

  const handleModelDraftChange = (value: string) => {
    setModelDraft(value);
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      onChangeConfig({ model: trimmed });
    }
  };

  const handleModelDraftBlur = () => {
    const trimmed = modelDraft.trim();
    if (trimmed.length === 0) {
      setModelDraft(config.model);
    } else if (trimmed !== config.model) {
      onChangeConfig({ model: trimmed });
    }
  };

  const handleLmUrlBlur = () => {
    const trimmed = lmUrlDraft.trim();
    if (trimmed.length === 0) {
      setLmUrlDraft(config.lmStudioUrl);
      return;
    }
    if (trimmed !== config.lmStudioUrl) {
      onChangeConfig({ lmStudioUrl: trimmed });
    }
    onRefreshLmStudio(trimmed);
  };

  const handleLmModelDraftChange = (value: string) => {
    setLmModelDraft(value);
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      onChangeConfig({ lmStudioModel: trimmed });
    }
  };

  const handleLmModelDraftBlur = () => {
    const trimmed = lmModelDraft.trim();
    if (trimmed.length === 0) {
      setLmModelDraft(config.lmStudioModel);
    } else if (trimmed !== config.lmStudioModel) {
      onChangeConfig({ lmStudioModel: trimmed });
    }
  };

  const lmSelectValue = lmStudioModels.includes(config.lmStudioModel)
    ? config.lmStudioModel
    : CUSTOM_MODEL_VALUE;

  const lmDetailById = useMemo(() => {
    const map = new Map<string, { readonly type: string; readonly state: string }>();
    for (const detail of lmStudioModelDetails) {
      map.set(detail.id, detail);
    }
    return map;
  }, [lmStudioModelDetails]);

  const formatLmOptionLabel = (modelId: string): string => {
    const detail = lmDetailById.get(modelId);
    if (detail === undefined) {
      return modelId;
    }
    const tags: string[] = [];
    if (detail.type === 'decision') {
      tags.push('decision');
    } else if (detail.type === 'llm') {
      tags.push('llm');
    }
    if (detail.state === 'loaded') {
      tags.push('carregado');
    } else if (detail.state === 'not-loaded') {
      tags.push('não carregado');
    }
    return tags.length > 0 ? `${modelId} (${tags.join(' · ')})` : modelId;
  };

  return (
    <section className="ai-panel" aria-label="Painel do Agente IA">
      <header className="ai-panel-header">
        <div className="ai-panel-heading">
          <BotIcon size={15} className="ai-panel-icon" />
          <h2 className="ai-panel-title">AGENTE IA</h2>
          <span className="ai-status-pill" data-status={status}>
            <span className="ai-status-dot" aria-hidden="true" />
            {RUNTIME_STATUS_LABEL[status]}
          </span>
        </div>

        <div className="ai-panel-header-actions">
          <button
            type="button"
            className="ai-icon-btn"
            onClick={onClearLogs}
            disabled={logs.length === 0}
            aria-label="Limpar logs da IA"
            title="Limpar logs"
          >
            <TrashIcon size={14} />
          </button>
          <button
            type="button"
            className="ai-icon-btn"
            onClick={onClose}
            aria-label="Fechar painel de IA"
            title="Fechar painel"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      <div className="ai-primary-actions">
        <button
          type="button"
          className={config.enabled ? 'btn btn-compact ai-toggle-btn ai-toggle-active' : 'btn btn-primary btn-compact ai-toggle-btn'}
          onClick={onToggleEnabled}
          aria-pressed={config.enabled}
        >
          {config.enabled ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
          {config.enabled ? 'Pausar IA' : 'Ativar IA'}
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-compact ai-step-btn"
          onClick={onTriggerSingleMove}
          disabled={isBusy}
          title="Executar 1 jogada da IA"
        >
          <StepForwardIcon size={14} />
          1 jogada
        </button>
      </div>

      <div className="ai-controls">
        <div
          className="ai-segmented ai-segmented-5"
          role="group"
          aria-label="Provedor da IA"
        >
          {PROVIDER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="ai-segmented-btn"
              title={option.title}
              aria-pressed={config.provider === option.value}
              onClick={() => {
                onChangeConfig({ provider: option.value });
                if (option.value === 'lmstudio') {
                  onRefreshLmStudio();
                }
              }}
            >
              {option.label}
            </button>
          ))}
        </div>

        {config.provider === 'lmstudio' && (
          <div className="ai-openai-fields">
            <div className="ai-lmstudio-status-bar">
              <span className="ai-lmstudio-indicator" data-online={lmStudioOnline}>
                <span className="ai-status-dot" aria-hidden="true" />
                {lmStudioOnline
                  ? `Online (${lmStudioModels.length} ${lmStudioModels.length === 1 ? 'modelo' : 'modelos'})`
                  : 'LM Studio offline'}
              </span>
              <button
                type="button"
                className="ai-lmstudio-refresh"
                onClick={() => onRefreshLmStudio(lmUrlDraft.trim() || config.lmStudioUrl)}
              >
                Atualizar
              </button>
            </div>

            {!lmStudioOnline && (
              <div className="ai-setup-banner" role="status">
                <p className="ai-setup-text">
                  Inicie o <code>Local Server</code> no LM Studio (porta <code>1234</code>) com um
                  modelo carregado e clique em Atualizar.
                </p>
              </div>
            )}

            <div className="ai-model-row">
              <label htmlFor={lmUrlId} className="ai-field-label">
                Servidor LM Studio
              </label>
              <input
                id={lmUrlId}
                type="url"
                className="ai-input"
                value={lmUrlDraft}
                onChange={(e) => setLmUrlDraft(e.target.value)}
                onBlur={handleLmUrlBlur}
                placeholder="http://127.0.0.1:1234"
                spellCheck={false}
                autoComplete="off"
                aria-label="URL do servidor LM Studio"
              />
            </div>

            <div className="ai-model-row">
              <label htmlFor={lmModelInputId} className="ai-field-label">
                Modelo local
              </label>
              <div className={lmStudioModels.length > 0 ? 'ai-model-inputs' : undefined}>
                {lmStudioModels.length > 0 && (
                  <select
                    id={lmModelSelectId}
                    className="ai-select"
                    value={lmSelectValue}
                    onChange={(e) => {
                      if (e.target.value !== CUSTOM_MODEL_VALUE) {
                        setLmModelDraft(e.target.value);
                        onChangeConfig({ lmStudioModel: e.target.value });
                      }
                    }}
                    aria-label="Modelos carregados no LM Studio"
                  >
                    {lmStudioModels.map((modelId) => (
                      <option key={modelId} value={modelId}>
                        {formatLmOptionLabel(modelId)}
                      </option>
                    ))}
                    {lmSelectValue === CUSTOM_MODEL_VALUE && (
                      <option value={CUSTOM_MODEL_VALUE}>Personalizado</option>
                    )}
                  </select>
                )}
                <input
                  id={lmModelInputId}
                  type="text"
                  className="ai-input"
                  value={lmModelDraft}
                  onChange={(e) => handleLmModelDraftChange(e.target.value)}
                  onBlur={handleLmModelDraftBlur}
                  placeholder="jebadiah-4b-v2"
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="ID do modelo no LM Studio"
                />
              </div>
            </div>

            <div className="ai-effort-row">
              <span className="ai-field-label">Raciocínio</span>
              <div
                className="ai-segmented ai-segmented-3"
                role="group"
                aria-label="Esforço de raciocínio LM Studio"
              >
                {EFFORT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="ai-segmented-btn"
                    aria-pressed={config.reasoningEffort === option.value}
                    onClick={() => onChangeConfig({ reasoningEffort: option.value })}
                  >
                    {option.value === 'minimal' ? 'Rápido' : option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {config.provider === 'decisions' && (
          <div className="ai-openai-fields">
            {!serverConfigured && (
              <div className="ai-setup-banner" role="status">
                <p className="ai-setup-text">
                  Configure <code>OPENAI_API_KEY</code> em <code>.env.local</code> e reinicie o dev server
                </p>
                <button
                  type="button"
                  className="ai-setup-action"
                  onClick={() => onChangeConfig({ provider: 'local' })}
                >
                  Usar modo Local agora
                </button>
              </div>
            )}

            <div className="ai-decisions-info">
              <span className="ai-decisions-badge">{DECISIONS_MODEL}</span>
              <span className="ai-decisions-meta">POST /v1/decisions · 0 output tokens</span>
            </div>
          </div>
        )}

        {config.provider === 'gemini' && (
          <div className="ai-openai-fields">
            {!geminiConfigured && (
              <div className="ai-setup-banner" role="status">
                <p className="ai-setup-text">
                  Configure <code>GEMINI_API_KEY</code> em <code>.env.local</code> e reinicie o dev server
                </p>
                <button
                  type="button"
                  className="ai-setup-action"
                  onClick={() => onChangeConfig({ provider: 'local' })}
                >
                  Usar modo Local agora
                </button>
              </div>
            )}

            <div className="ai-decisions-info">
              <span className="ai-decisions-badge">{geminiDecisionsModel}</span>
              <span className="ai-decisions-meta">POST /v1beta/decisions · 0 output tokens</span>
            </div>
          </div>
        )}

        {config.provider === 'responses' && (
          <div className="ai-openai-fields">
            {!serverConfigured && (
              <div className="ai-setup-banner" role="status">
                <p className="ai-setup-text">
                  Configure <code>OPENAI_API_KEY</code> em <code>.env.local</code> e reinicie o dev server
                </p>
                <button
                  type="button"
                  className="ai-setup-action"
                  onClick={() => onChangeConfig({ provider: 'local' })}
                >
                  Usar modo Local agora
                </button>
              </div>
            )}

            <div className="ai-model-row">
              <label htmlFor={modelSelectId} className="ai-field-label">
                Modelo
              </label>
              <div className="ai-model-inputs">
                <select
                  id={modelSelectId}
                  className="ai-select"
                  value={selectValue}
                  onChange={(e) => handleModelSelectChange(e.target.value)}
                  aria-label="Predefinição de modelo OpenAI"
                >
                  {OPENAI_MODEL_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                  {selectValue === CUSTOM_MODEL_VALUE && (
                    <option value={CUSTOM_MODEL_VALUE}>Personalizado</option>
                  )}
                </select>
                <input
                  id={modelInputId}
                  type="text"
                  className="ai-input"
                  value={modelDraft}
                  onChange={(e) => handleModelDraftChange(e.target.value)}
                  onBlur={handleModelDraftBlur}
                  placeholder="slug do modelo"
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="Slug personalizado do modelo OpenAI"
                />
              </div>
            </div>

            <div className="ai-effort-row">
              <span className="ai-field-label">Raciocínio</span>
              <div
                className="ai-segmented ai-segmented-3"
                role="group"
                aria-label="Esforço de raciocínio"
              >
                {EFFORT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="ai-segmented-btn"
                    aria-pressed={config.reasoningEffort === option.value}
                    onClick={() => onChangeConfig({ reasoningEffort: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="ai-timing-block">
          <label htmlFor={realTimeId} className="ai-checkbox-row">
            <div className="ai-checkbox-copy">
              <span className="ai-checkbox-title">Tempo real</span>
              <span className="ai-checkbox-hint">
                {gameId === 'snake'
                  ? 'Avanço contínuo enquanto pensa'
                  : gameId === 'breakout'
                    ? 'Bola em movimento enquanto pensa'
                    : gameId === 'tetris' ? 'Gravidade ativa enquanto pensa' : 'O jogo continua enquanto a IA decide.'}
              </span>
            </div>
            <input
              id={realTimeId}
              type="checkbox"
              className="checkbox-input"
              checked={config.realTimeGravity}
              onChange={(e) => onChangeConfig({ realTimeGravity: e.target.checked })}
            />
          </label>

          {(gameId === 'tetris' || gameId === 'snake') && (
            <div className="ai-speed-row">
              <label htmlFor={speedId} className="ai-field-label">
                Ritmo
              </label>
              <input
                id={speedId}
                type="range"
                className="range-input ai-speed-slider"
                min={20}
                max={120}
                step={5}
                value={config.stepIntervalMs}
                onChange={(e) => onChangeConfig({ stepIntervalMs: Number(e.target.value) })}
              />
              <span className="ai-speed-value tabular">{config.stepIntervalMs} ms</span>
            </div>
          )}
        </div>
      </div>

      <div className="ai-telemetry-bar" aria-label="Telemetria da IA">
        <div className="ai-telemetry-cell">
          <span className="ai-telemetry-label">Latência</span>
          <span className="ai-telemetry-value tabular">
            {avgLatencyMs !== null ? `${Math.round(avgLatencyMs)}ms` : '—'}
          </span>
        </div>
        <div className="ai-telemetry-cell">
          <span className="ai-telemetry-label">Jogadas</span>
          <span className="ai-telemetry-value tabular">{intFormatter.format(completedMoves)}</span>
        </div>
        <div
          className="ai-telemetry-cell"
          title="Turnos em que a peça travou antes da resposta chegar"
        >
          <span className="ai-telemetry-label">Perdidas</span>
          <span
            className={staleTurns > 0 ? 'ai-telemetry-value ai-telemetry-warn tabular' : 'ai-telemetry-value tabular'}
          >
            {intFormatter.format(staleTurns)}
          </span>
        </div>
        <div
          className="ai-telemetry-cell"
          title={`Entrada: ${intFormatter.format(totalTokens.input)} · Saída: ${intFormatter.format(totalTokens.output)}`}
        >
          <span className="ai-telemetry-label">Tokens</span>
          <span className="ai-telemetry-value tabular">{formatTokens(totalTokenCount)}</span>
        </div>
      </div>

      <div className="ai-log-section">
        <div className="ai-log-subheader">
          <span className="ai-log-subheader-title">
            <TerminalIcon size={12} />
            Decisões ao vivo
          </span>
          <span className="ai-log-count tabular">{logs.length}</span>
        </div>

        <div className="ai-log-stream" role="log" aria-live="polite" aria-relevant="additions text">
          {orderedLogs.length === 0 ? (
            <div className="ai-log-empty">
              <TerminalIcon size={18} className="ai-log-empty-icon" />
              <p className="ai-log-empty-text">
                Ative a IA ou clique em 1 jogada para acompanhar as decisões ao vivo.
              </p>
            </div>
          ) : (
            orderedLogs.map((entry) => {
              const badgeLabel = entry.badgeLabel ?? entry.piece;
              const badgeColor =
                entry.badgeLabel !== undefined
                  ? (entry.badgeColor ?? '#4ADE80')
                  : PIECE_PALETTE[entry.piece].fill;
              const isHexColor = /^#[0-9a-fA-F]{6}$/.test(badgeColor);
              const move = entry.chosenMove;
              const decision = entry.decision;
              const metaChips = entry.metaChips;
              const hasGenericMeta = metaChips !== undefined && metaChips.length > 0;
              const actionLabels = entry.actionLabels;
              const hasActionLabels = actionLabels !== undefined && actionLabels.length > 0;
              const winnerMoveId = move?.id ?? decision?.moveId ?? null;

              return (
                <article
                  key={entry.id}
                  className="ai-log-card"
                  data-status={entry.status}
                >
                  <div className="ai-log-top">
                    <div className="ai-log-identity">
                      <span className="ai-log-turn tabular">#{entry.turn}</span>
                      <span
                        className="ai-piece-badge"
                        style={{
                          color: badgeColor,
                          borderColor: isHexColor ? `${badgeColor}66` : badgeColor,
                          backgroundColor: isHexColor ? `${badgeColor}1F` : 'var(--bg-panel)',
                        }}
                      >
                        {badgeLabel}
                      </span>
                      <span className="ai-entry-status" data-status={entry.status}>
                        {LOG_STATUS_LABEL[entry.status]}
                      </span>
                    </div>
                    <span className="ai-log-latency tabular">
                      {formatLatency(entry, now)}
                    </span>
                  </div>

                  {hasGenericMeta ? (
                    <div className="ai-log-meta">
                      {metaChips.map((chip, idx) => (
                        <span key={`${entry.id}-meta-${idx}`} className="ai-meta-chip tabular">
                          {chip}
                        </span>
                      ))}
                      {decision !== null && (
                        <span className="ai-goal-tag" data-goal={decision.goal}>
                          {(gameId === 'snake'
                            ? SNAKE_GOAL_LABEL
                            : gameId === 'breakout'
                              ? BREAKOUT_GOAL_LABEL
                              : gameId === 'tetris' ? GOAL_LABEL : ARCADE_GOAL_LABEL)[decision.goal]}
                        </span>
                      )}
                    </div>
                  ) : (
                    move !== null && (
                      <div className="ai-log-meta">
                        {move.useHold && (
                          <span className="ai-meta-chip ai-meta-hold">Hold</span>
                        )}
                        <span className="ai-meta-chip tabular">Rot {move.rotation}</span>
                        <span className="ai-meta-chip tabular">
                          Col {getDisplayColumn(move.piece, move.rotation, move.targetX)}
                        </span>
                        {move.linesCleared > 0 && (
                          <span className="ai-meta-chip ai-meta-lines tabular">
                            +{move.linesCleared}L
                          </span>
                        )}
                        {decision !== null && (
                          <span className="ai-goal-tag" data-goal={decision.goal}>
                            {GOAL_LABEL[decision.goal]}
                          </span>
                        )}
                      </div>
                    )
                  )}

                  {hasActionLabels ? (
                    <div className="ai-log-actions" aria-label="Sequência de ações">
                      {actionLabels.map((label, idx) => (
                        <span key={`${entry.id}-act-${idx}`} className="ai-action-chip">
                          {label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    entry.actions.length > 0 && (
                      <div className="ai-log-actions" aria-label="Sequência de ações">
                        {entry.actions.map((action, idx) => (
                          <span key={`${entry.id}-${idx}-${action}`} className="ai-action-chip">
                            {ACTION_SYMBOLS[action]}
                          </span>
                        ))}
                      </div>
                    )
                  )}

                  {entry.metrics !== null && entry.metrics.topProbabilities.length > 0 && (
                    <div className="ai-prob-block" aria-label="Probabilidades das jogadas">
                      <div className="ai-prob-summary">
                        <span className="ai-prob-stat tabular">
                          Confiança {Math.round(entry.metrics.confidence * 100)}%
                        </span>
                        {entry.metrics.dangerProbability !== null && (
                          <span
                            className="ai-prob-stat tabular"
                            data-danger={entry.metrics.dangerProbability >= 0.6}
                          >
                            Risco {Math.round(entry.metrics.dangerProbability * 100)}%
                          </span>
                        )}
                        {entry.metrics.cachedTokens > 0 && (
                          <span className="ai-prob-stat tabular">
                            Cache {entry.metrics.cachedTokens}
                          </span>
                        )}
                      </div>
                      <div className="ai-prob-bars">
                        {entry.metrics.topProbabilities.map((item) => {
                          const pct = Math.round(item.probability * 100);
                          const isWinner = winnerMoveId !== null && item.moveId === winnerMoveId;
                          return (
                            <div
                              key={`${entry.id}-prob-${item.moveId}`}
                              className="ai-prob-row"
                              data-winner={isWinner}
                            >
                              <span className="ai-prob-label">{item.label}</span>
                              <span className="ai-prob-track" aria-hidden="true">
                                <span
                                  className="ai-prob-fill"
                                  style={{ width: `${Math.max(2, pct)}%` }}
                                />
                              </span>
                              <span className="ai-prob-pct tabular">{pct}%</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {entry.status === 'error' ? (
                    <p className="ai-log-text ai-log-text-error">
                      {entry.errorMessage ?? 'Erro ao consultar o modelo.'}
                    </p>
                  ) : entry.status === 'stale' ? (
                    <p className="ai-log-text ai-log-text-stale">
                      {entry.errorMessage ?? 'Peça travou antes da resposta.'}
                    </p>
                  ) : decision !== null && decision.reason.length > 0 ? (
                    <p className="ai-log-text">{decision.reason}</p>
                  ) : entry.streamText.length > 0 ? (
                    <p className="ai-log-text ai-log-stream-text">
                      {entry.streamText}
                      {entry.status === 'thinking' && (
                        <span className="ai-stream-cursor" aria-hidden="true" />
                      )}
                    </p>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

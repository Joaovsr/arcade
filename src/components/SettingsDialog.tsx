import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { GameAction } from '../engine/types';
import { formatKeyCode } from '../input/keyLabels';
import {
  DEFAULT_KEY_BINDINGS,
  type EffectsIntensity,
  type Settings,
  type ThemeId,
} from '../storage/types';
import { CloseIcon } from './Icons';

interface SettingsDialogProps {
  readonly open: boolean;
  readonly settings: Settings;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly onClose: () => void;
  readonly onChange: (next: Settings) => void;
  readonly onToggleFullscreen: () => void;
}

const EFFECTS_OPTIONS: readonly { readonly value: EffectsIntensity; readonly label: string }[] = [
  { value: 'off', label: 'Desligado' },
  { value: 'subtle', label: 'Sutil' },
  { value: 'normal', label: 'Normal' },
];

const THEME_OPTIONS: readonly {
  readonly value: ThemeId;
  readonly label: string;
  readonly swatch: string;
}[] = [
  { value: 'obsidian', label: 'Obsidian', swatch: '#A78BFA' },
  { value: 'carbon', label: 'Carbon', swatch: '#22D3EE' },
  { value: 'slate-light', label: 'Slate Light', swatch: '#F5F7FB' },
];

const ACTION_ROWS: readonly { readonly action: GameAction; readonly label: string }[] = [
  { action: 'moveLeft', label: 'Esquerda' },
  { action: 'moveRight', label: 'Direita' },
  { action: 'softDrop', label: 'Descer' },
  { action: 'hardDrop', label: 'Queda rápida' },
  { action: 'rotateCW', label: 'Girar horário' },
  { action: 'rotateCCW', label: 'Girar anti-horário' },
  { action: 'hold', label: 'Hold' },
  { action: 'pause', label: 'Pausar' },
];

const DIALOG_CLOSEDBY_ATTR: Record<string, string> = { closedby: 'any' };

function isPointOutsideDialog(dialog: HTMLDialogElement, clientX: number, clientY: number): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

export function SettingsDialog({
  open,
  settings,
  isFullscreen,
  fullscreenSupported,
  onClose,
  onChange,
  onToggleFullscreen,
}: SettingsDialogProps) {
  const titleId = useId();
  const musicId = useId();
  const sfxId = useId();
  const vibrationId = useId();
  const particlesId = useId();
  const ghostId = useId();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);
  const [capturingAction, setCapturingAction] = useState<GameAction | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      setCapturingAction(null);
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open]);

  useEffect(() => {
    if (!capturingAction) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setCapturingAction(null);
        return;
      }

      const nextCode = e.code;
      const prevCode = settings.keyBindings[capturingAction];
      const updated = { ...settings.keyBindings };

      for (const row of ACTION_ROWS) {
        if (row.action !== capturingAction && updated[row.action] === nextCode) {
          updated[row.action] = prevCode;
        }
      }
      updated[capturingAction] = nextCode;

      onChange({
        ...settings,
        keyBindings: updated,
      });
      setCapturingAction(null);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [capturingAction, settings, onChange]);

  const handlePointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) {
      pointerDownOutsideRef.current = false;
      return;
    }
    pointerDownOutsideRef.current = isPointOutsideDialog(dialog, e.clientX, e.clientY);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    const dialog = dialogRef.current;
    const wasOutside = pointerDownOutsideRef.current;
    pointerDownOutsideRef.current = false;
    if (!dialog || !wasOutside || e.target !== dialog) {
      return;
    }
    if (isPointOutsideDialog(dialog, e.clientX, e.clientY)) {
      dialog.close();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        setCapturingAction(null);
        onClose();
      }}
      onCancel={(e) => {
        if (capturingAction) {
          e.preventDefault();
          setCapturingAction(null);
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      {...DIALOG_CLOSEDBY_ATTR}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          Configurações
        </h1>
        <button
          type="button"
          className="icon-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Fechar configurações"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div className="dialog-body">
        <section className="settings-section">
          <h2 className="settings-section-title">Áudio</h2>
          <div className="settings-group">
            <div className="setting-row">
              <label htmlFor={musicId} className="setting-label">
                Volume da música
              </label>
              <div className="range-wrap">
                <input
                  id={musicId}
                  type="range"
                  className="range-input"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(settings.musicVolume * 100)}
                  onChange={(e) =>
                    onChange({
                      ...settings,
                      musicVolume: Number(e.target.value) / 100,
                    })
                  }
                />
                <span className="range-value">
                  {Math.round(settings.musicVolume * 100)}%
                </span>
              </div>
            </div>

            <div className="setting-row">
              <label htmlFor={sfxId} className="setting-label">
                Volume dos efeitos sonoros
              </label>
              <div className="range-wrap">
                <input
                  id={sfxId}
                  type="range"
                  className="range-input"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(settings.sfxVolume * 100)}
                  onChange={(e) =>
                    onChange({
                      ...settings,
                      sfxVolume: Number(e.target.value) / 100,
                    })
                  }
                />
                <span className="range-value">
                  {Math.round(settings.sfxVolume * 100)}%
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <h2 className="settings-section-title">Visual e Experiência</h2>
          <div className="settings-group">
            <div className="setting-row">
              <div className="setting-label-wrap">
                <label htmlFor={ghostId} className="setting-label">
                  Ghost piece
                </label>
                <span className="setting-hint">Mostra onde a peça vai pousar</span>
              </div>
              <input
                id={ghostId}
                type="checkbox"
                className="checkbox-input"
                checked={settings.showGhost}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    showGhost: e.target.checked,
                  })
                }
              />
            </div>

            <div className="setting-row">
              <div className="setting-label-wrap">
                <label htmlFor={particlesId} className="setting-label">
                  Partículas
                </label>
                <span className="setting-hint">Faíscas ao limpar linhas e quedas rápidas</span>
              </div>
              <input
                id={particlesId}
                type="checkbox"
                className="checkbox-input"
                checked={settings.particles}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    particles: e.target.checked,
                  })
                }
              />
            </div>

            <div className="setting-row setting-row-column">
              <span className="setting-label">Intensidade visual</span>
              <div className="segmented-control" role="group" aria-label="Intensidade visual">
                {EFFECTS_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="segmented-btn"
                    aria-pressed={settings.effectsIntensity === option.value}
                    onClick={() =>
                      onChange({
                        ...settings,
                        effectsIntensity: option.value,
                      })
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row setting-row-column">
              <span className="setting-label">Tema</span>
              <div className="segmented-control" role="group" aria-label="Tema de cores">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="segmented-btn"
                    aria-pressed={settings.theme === option.value}
                    onClick={() =>
                      onChange({
                        ...settings,
                        theme: option.value,
                      })
                    }
                  >
                    <span
                      className="theme-swatch"
                      style={{ backgroundColor: option.swatch }}
                      aria-hidden="true"
                    />
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-label-wrap">
                <label htmlFor={vibrationId} className="setting-label">
                  Vibração
                </label>
                <span className="setting-hint">Resposta tátil em dispositivos móveis</span>
              </div>
              <input
                id={vibrationId}
                type="checkbox"
                className="checkbox-input"
                checked={settings.vibration}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    vibration: e.target.checked,
                  })
                }
              />
            </div>

            <div className="setting-row">
              <div className="setting-label-wrap">
                <span className="setting-label">Modo tela cheia</span>
                <span className="setting-hint">
                  {fullscreenSupported
                    ? isFullscreen
                      ? 'Ativo no momento'
                      : 'Expande o jogo para toda a tela'
                    : 'Indisponível neste navegador'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                disabled={!fullscreenSupported}
                aria-pressed={isFullscreen}
                onClick={onToggleFullscreen}
              >
                {isFullscreen ? 'Sair' : 'Ativar'}
              </button>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-header">
            <h2 className="settings-section-title">Controles</h2>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setCapturingAction(null);
                onChange({
                  ...settings,
                  keyBindings: DEFAULT_KEY_BINDINGS,
                });
              }}
            >
              Restaurar padrão
            </button>
          </div>

          <div className="keybind-grid">
            {ACTION_ROWS.map((row) => {
              const isCapturing = capturingAction === row.action;
              return (
                <div key={row.action} className="keybind-row">
                  <span className="keybind-action">{row.label}</span>
                  <button
                    type="button"
                    className="keybind-btn"
                    data-capturing={isCapturing}
                    aria-label={
                      isCapturing
                        ? `Pressione uma tecla para ${row.label}. Pressione Esc para cancelar.`
                        : `Alterar tecla para ${row.label}, atual ${formatKeyCode(
                            settings.keyBindings[row.action],
                          )}`
                    }
                    onClick={() =>
                      setCapturingAction((current) =>
                        current === row.action ? null : row.action,
                      )
                    }
                  >
                    {isCapturing
                      ? 'Tecla...'
                      : formatKeyCode(settings.keyBindings[row.action])}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </dialog>
  );
}

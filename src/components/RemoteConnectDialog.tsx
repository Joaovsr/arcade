import QRCode from 'qrcode';
import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { RemoteHostSnapshot } from '../platform/remoteClient';
import { CheckIcon, CloseIcon, CopyIcon, RefreshIcon, SmartphoneIcon } from './Icons';

export interface RemoteConnectDialogProps {
  readonly open: boolean;
  readonly snapshot: RemoteHostSnapshot;
  readonly onClose: () => void;
  readonly onSelectHost: (host: string) => void;
  readonly onRegenerateRoom: () => void;
}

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

export function RemoteConnectDialog({
  open,
  snapshot,
  onClose,
  onSelectHost,
  onRegenerateRoom,
}: RemoteConnectDialogProps) {
  const titleId = useId();
  const hostSelectId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);
  const prevCountRef = useRef(snapshot.controllerCount);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [justConnected, setJustConnected] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      prevCountRef.current = snapshot.controllerCount;
      setJustConnected(false);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      prevCountRef.current = snapshot.controllerCount;
      return;
    }
    const prev = prevCountRef.current;
    prevCountRef.current = snapshot.controllerCount;

    if (prev === 0 && snapshot.controllerCount > 0) {
      setJustConnected(true);
      const timer = window.setTimeout(() => {
        dialogRef.current?.close();
      }, 950);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, snapshot.controllerCount]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(snapshot.connectUrl, {
      margin: 2,
      width: 440,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090B11',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrError('Não foi possível gerar o QR code.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, snapshot.connectUrl]);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyLink = () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard
      .writeText(snapshot.connectUrl)
      .then(() => setCopied(true))
      .catch(() => undefined);
  };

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

  const isConnected = snapshot.controllerCount > 0;
  const statusText = isConnected
    ? snapshot.controllerCount === 1
      ? '1 celular conectado'
      : `${snapshot.controllerCount} celulares conectados`
    : snapshot.status === 'connected'
      ? 'Aguardando leitura do QR code'
      : snapshot.status === 'reconnecting'
        ? 'Reconectando ao servidor local...'
        : 'Preparando conexão local...';

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog remote-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      {...DIALOG_CLOSEDBY_ATTR}
    >
      <div className="dialog-header">
        <div className="remote-dialog-title-wrap">
          <SmartphoneIcon size={18} />
          <h1 id={titleId} className="dialog-title">
            Controle no celular
          </h1>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Fechar janela de pareamento"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div className="dialog-body remote-dialog-body">
        <p className="remote-dialog-intro">
          Aponte a câmera do celular na mesma rede Wi-Fi para controlar Tetris, Snake e Breakout sem
          instalar nada.
        </p>

        <div
          className="remote-status-banner"
          data-connected={isConnected ? 'true' : 'false'}
          role="status"
          aria-live="polite"
        >
          <span className="remote-status-dot" aria-hidden="true" />
          <span>{justConnected ? 'Celular conectado. Bom jogo.' : statusText}</span>
        </div>

        <div className="remote-qr-stage">
          <div className="remote-qr-frame">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR code para conectar celular na sala ${snapshot.roomCode}`}
                width={220}
                height={220}
                className="remote-qr-img"
              />
            ) : (
              <div className="remote-qr-placeholder" aria-busy="true">
                {qrError ?? 'Gerando QR code...'}
              </div>
            )}
          </div>

          <div className="remote-code-bar">
            <div className="remote-code-meta">
              <span className="remote-code-label">Código da sala</span>
              <span className="remote-code-value tabular">{snapshot.roomCode}</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={onRegenerateRoom}
              title="Gerar um novo código e desconectar celulares atuais"
            >
              <RefreshIcon size={13} />
              Novo código
            </button>
          </div>
        </div>

        {snapshot.isLocalhostFallback && (
          <div className="remote-warning-box" role="alert">
            Nenhum endereço Wi-Fi local foi detectado. Conecte o computador e o celular na mesma
            rede ou abra o app pelo IP da rede.
          </div>
        )}

        {snapshot.error && (
          <div className="remote-warning-box" role="alert">
            {snapshot.error}
          </div>
        )}

        {snapshot.lanAddresses.length > 1 && (
          <div className="remote-host-picker">
            <label htmlFor={hostSelectId} className="remote-field-label">
              Endereço na rede local
            </label>
            <select
              id={hostSelectId}
              className="remote-host-select"
              value={snapshot.selectedHost ?? snapshot.lanAddresses[0]}
              onChange={(e) => onSelectHost(e.target.value)}
            >
              {snapshot.lanAddresses.map((ip) => (
                <option key={ip} value={ip}>
                  {ip}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="remote-link-box">
          <code className="remote-link-code">{snapshot.connectUrl}</code>
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={handleCopyLink}
          >
            {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            {copied ? 'Copiado' : 'Copiar link'}
          </button>
        </div>

        <ol className="remote-steps-list">
          <li>Escaneie o QR code com a câmera do celular.</li>
          <li>Os botões mudam automaticamente para o jogo aberto no computador.</li>
          <li>Você pode iniciar, pausar e trocar de jogo direto pelo celular.</li>
        </ol>
      </div>
    </dialog>
  );
}

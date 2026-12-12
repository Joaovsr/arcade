# TETRIS.

Jogo de Tetris moderno, responsivo para desktop e celular, com motor Guideline em TypeScript puro, renderização em Canvas 2D HiDPI, áudio procedural em Web Audio API e agente de IA em tempo real conectado à **OpenAI Decisions API (`gpt-6-luna`)**, **Gemini Decisions API (`gemini-decision-1`)**, **OpenAI Responses API** e **LM Studio** local (`jebadiah-4b-v2`).

![Interface desktop do TETRIS.](./docs/screenshots/desktop-gameplay.png)

## O que o projeto entrega

- **Motor Tetris padrão Guideline**: gerador justo 7-bag, rotação SRS com wall kicks completos para `I` e `JLSTZ`, lock delay de `500 ms` com limite de 15 resets, Hold, Ghost Piece, Combo consecutivo e Back-to-Back Tetris.
- **60fps sem re-renderização por frame**: o loop `requestAnimationFrame` atualiza o motor e desenha tabuleiro, peças, peça fantasma, alvo da IA, varredura de linhas e partículas direto no Canvas 2D HiDPI. A interface React recebe apenas eventos discretos de HUD.
- **Layout adaptativo sem rolagem**: desktop em 3 colunas, tablet compacto, mobile retrato com controles ergonômicos abaixo do tabuleiro e mobile paisagem com controles divididos nas laterais, usando `100dvh` e `env(safe-area-inset-*)`.
- **Áudio procedural sem arquivos externos**: efeitos sonoros e trilha ambiente sutil sintetizados em tempo real via Web Audio API, com controles independentes de volume.
- **Configurações e temas persistidos**: modal nativo `<dialog>` com `closedby="any"`, três temas via variáveis CSS (`Obsidian`, `Carbon` e `Slate Light`), intensidade visual, partículas, vibração tátil, Ghost Piece, tela cheia e remapeamento interativo de teclas salvo em `localStorage`.

## Agente de IA em tempo real

O botão **IA** no cabeçalho abre o painel de decisões ao vivo. A cada peça, o gerador enumera todas as posições finais legais (incluindo Hold quando disponível), envia o estado ao provedor escolhido, desenha o contorno tracejado ciano do alvo no tabuleiro e executa a sequência de comandos passo a passo via `engine.dispatch()` enquanto a gravidade continua ativa.

![Agente de IA jogando em tempo real com probabilidades e logs ao vivo](./docs/screenshots/desktop-ai-agent.png)

### Provedores disponíveis

| Provedor | Endpoint e modelo | Como funciona |
| --- | --- | --- |
| **OpenAI Decisions** | `POST /v1/decisions` com `gpt-6-luna` | Avalia três perguntas tipadas (`best_move`, `strategy_goal` e `board_danger`) em uma chamada com `output_tokens: 0`, prompt caching explícito e barras de probabilidade calibradas no log. |
| **Gemini Decisions** | `POST /v1beta/decisions` com `gemini-decision-1` | Integração direta com a [Gemini Decisions API](https://aistudio.google.com/docs/decisions-api) avaliando `best_move` (`choice`), `strategy_goal` (`choice`) e `board_danger` (`noul`) em uma única passagem com `0 output tokens` e probabilidades calibradas. |
| **OpenAI Responses** | `POST /v1/responses` com `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-5-mini` ou slug customizado | Streaming SSE com `json_schema` estrito e execução antecipada assim que `moveId` chega no stream. |
| **LM Studio (local)** | `http://127.0.0.1:1234/v1/chat/completions` (ex.: `jebadiah-4b-v2`) | Autodescoberta de modelos carregados, suporte a `reasoning_effort` (`Rápido`, `Baixo`, `Médio`), serialização para GPU local de slot único e extração de blocos `<think>`. |
| **Local (heurístico)** | Execução 100% no navegador (`heuristic-v1`) | Avalia linhas limpas, buracos, altura e relevo sem chamadas externas e exibe probabilidades softmax para testes sem custo. |

## Experiência mobile

O layout mobile separa o cabeçalho compacto, a faixa horizontal de pontuação com mini previews de Hold e Next, o tabuleiro centralizado de células quadradas e os botões touch com suporte a pressionamento contínuo (DAS/ARR) e vibração opcional.

<p align="center">
  <img src="./docs/screenshots/mobile-portrait.png" alt="Layout mobile retrato do TETRIS. com controles touch" width="320" />
</p>

## Como executar

### Requisitos

- Node.js 20 ou superior (testado em Node `v24.14.0`).

### Instalação e desenvolvimento

```sh
npm install
npm run dev
```

Abra o endereço exibido pelo Vite (padrão `http://localhost:5173`).

### Configurar OpenAI, Gemini e LM Studio

Copie `.env.example` para `.env.local` na raiz do projeto:

```sh
cp .env.example .env.local
```

Edite `.env.local` com a sua chave (o arquivo é ignorado pelo Git):

```env
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-6.1-terra
GEMINI_API_KEY=AIza...
GEMINI_DECISIONS_MODEL=gemini-decision-1
LM_STUDIO_URL=http://127.0.0.1:1234
LM_STUDIO_MODEL=jebadiah-4b-v2
```

- **OpenAI Decisions (`gpt-6-luna`)** e **OpenAI Responses**: funcionam automaticamente após reiniciar o `npm run dev` com `OPENAI_API_KEY` definida.
- **Gemini Decisions (`gemini-decision-1`)**: funciona automaticamente após reiniciar o `npm run dev` com `GEMINI_API_KEY` (ou `GOOGLE_API_KEY`) definida.
- **LM Studio**: carregue o modelo (por exemplo `jebadiah-4b-v2`), inicie o **Local Server** na porta `1234`, abra a aba **LM Studio** no painel de IA e clique em **Atualizar**.

### Scripts disponíveis

| Comando | Ação |
| --- | --- |
| `npm run dev` | Inicia o servidor Vite com o proxy local de IA (`/api/ai/*`). |
| `npm run build` | Executa `tsc -b` e gera o bundle de produção em `dist/`. |
| `npm run preview` | Serve `dist/` localmente com o mesmo middleware de IA. |
| `npm run typecheck` | Executa checagem estrita de tipos (`tsc --noEmit`). |
| `npm test` | Roda a suíte Vitest (3 arquivos, 39 testes de motor, persistência e IA). |

## Controles padrão

Todos os atalhos podem ser remapeados em **Configurações**.

| Ação | Tecla padrão |
| --- | --- |
| Mover para esquerda / direita | `←` / `→` |
| Rotacionar sentido horário / anti-horário | `↑` / `Z` |
| Acelerar queda (soft drop) | `↓` |
| Queda instantânea (hard drop) | `Espaço` |
| Armazenar peça (Hold) | `C` |
| Pausar / continuar | `Esc` |

## Arquitetura

```text
server/
└── openaiProxy.ts          # Middleware Vite: OpenAI Decisions, OpenAI Responses e LM Studio local

src/
├── engine/                 # Lógica pura do Tetris (zero dependência de React ou DOM)
│   ├── types.ts            # Contratos de tabuleiro, peça, fases e eventos
│   ├── tetrominoes.ts      # Matrizes 4x4, paleta e tabelas SRS de wall kicks
│   ├── bag.ts              # Gerador 7-bag
│   ├── scoring.ts          # Pontuação Guideline, combos, B2B e gravidade
│   ├── TetrisEngine.ts     # Máquina de estados, colisão, lock delay, hold e ghost
│   └── __tests__/          # Testes comportamentais do motor
├── ai/                     # Agente de decisão desacoplado
│   ├── types.ts            # Contratos de candidatos, decisões, probabilidades e logs
│   ├── moveGenerator.ts    # Enumeração de jogadas legais e plano mínimo de ações
│   ├── localHeuristic.ts   # Política heurística local
│   ├── parseDecision.ts    # Parser estrito de borda e extração antecipada de moveId
│   ├── AiController.ts     # Loop em tempo real, cancelamento de turnos expirados e SSE
│   └── __tests__/          # Testes de geração de jogadas, parser e heurística
├── input/                  # KeyboardController (DAS/ARR), TouchController e rótulos de tecla
├── audio/                  # AudioEngine procedural em Web Audio API
├── renderer/               # BoardRenderer, Tetromino, GhostPiece e ParticleSystem (Canvas 2D)
├── storage/                # Validação de borda e persistência em localStorage
├── styles/                 # tokens.css (3 temas) e global.css (4 layouts responsivos)
└── components/             # GameLayout, GameHeader, GameBoard, ScorePanel, HoldPanel,
                            # NextPiecesPanel, LevelProgress, TouchControls, KeyboardHints,
                            # GameOverlay, SettingsDialog, AiLogPanel, TetrominoPreview e Icons
```

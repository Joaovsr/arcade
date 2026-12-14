# ARCADE.

Plataforma arcade multijogo moderna e responsiva para desktop e celular, reunindo **Tetris**, **Snake** e **Breakout** sobre motores puros em TypeScript, renderização em Canvas 2D HiDPI, áudio procedural em Web Audio API, **controle sem fio no celular via QR code** e agentes de IA em tempo real conectados à **OpenAI Decisions API (`gpt-6-luna`)**, **Gemini Decisions API (`gemini-decision-1`)**, **OpenAI Responses API** e **LM Studio** local.

![Interface desktop do ARCADE.](./docs/screenshots/desktop-gameplay.png)

## Jogos disponíveis

- **Tetris**: motor padrão Guideline em grade `10 × 20` com gerador justo 7-bag, rotação SRS com wall kicks completos para `I` e `JLSTZ`, lock delay de `500 ms` (15 resets), Hold, Ghost Piece, Combo consecutivo e Back-to-Back Tetris.
- **Snake**: grade `20 × 20` com controles responsivos no teclado, toque e swipe, além de agente de IA que planeja rotas completas até a maçã evitando colisões.
- **Breakout**: arena clássica de quebra de tijolos com física de rebote por ângulo de impacto na raquete, múltiplas fases, vidas, arraste direto na tela ou no trackpad remoto e agente de IA por jogada de rebote.
- **Página inicial (`ARCADE.`)**: catálogo com recordes individuais salvos por jogo, botão de abertura direta com IA e roteamento por hash (`#/`, `#/tetris`, `#/snake`, `#/breakout`, `#/remote/<SALA>`).

## Controle no celular via QR code

O botão **Celular** no cabeçalho abre um modal com QR code na rede Wi-Fi local. Ao escanear com a câmera do celular, sem instalar nenhum app, o navegador abre um gamepad adaptado automaticamente ao jogo ativo no computador:

- **Troca automática de layout**: botões de movimento com press/release (DAS/ARR), Hold, giros e Drop no Tetris; D-pad em cruz com suporte a swipe no Snake; trackpad horizontal contínuo e botão Lançar no Breakout.
- **Controle total da sessão**: escolha de jogo, início, pausa, reinício e retorno à tela inicial direto pelo celular.
- **Experiência mobile dedicada**: layout em `100dvh` com `env(safe-area-inset-*)`, Screen Wake Lock para manter a tela acesa e vibração tátil sincronizada com eventos da partida.
- **Baixa latência em rede local**: relay WebSocket dedicado em `/api/remote/ws` com detecção automática dos IPs Wi-Fi em `/api/remote/info`.

## Agente de IA em tempo real

O botão **IA** no cabeçalho abre o painel de decisões ao vivo em qualquer jogo. A cada decisão, o sistema apresenta opções neutras em ordem aleatória ao provedor selecionado, desenha o alvo planejado no tabuleiro e executa as ações enquanto o jogo segue em tempo real.

![Agente de IA jogando em tempo real com probabilidades e logs ao vivo](./docs/screenshots/desktop-ai-agent.png)

### Provedores disponíveis

| Provedor | Endpoint e modelo | Como funciona |
| --- | --- | --- |
| **OpenAI Decisions** | `POST /v1/decisions` com `gpt-6-luna` | Avalia perguntas tipadas (`best_move`, `strategy_goal` e `board_danger`) em uma chamada com `output_tokens: 0`, prompt caching explícito e barras de probabilidade calibradas no log. |
| **Gemini Decisions** | `POST /v1beta/decisions` com `gemini-decision-1` | Integração direta com a [Gemini Decisions API](https://aistudio.google.com/docs/decisions-api) avaliando `best_move` (`choice`), `strategy_goal` (`choice`) e `board_danger` (`noul`) em uma única passagem com `0 output tokens` e probabilidades calibradas. |
| **OpenAI Responses** | `POST /v1/responses` com `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-5-mini` ou slug customizado | Streaming SSE com `json_schema` estrito e execução antecipada assim que `moveId` chega no stream. |
| **LM Studio (local)** | `http://127.0.0.1:1234` (`/v1/chat/completions` e `/v1/decisions`) | Autodescoberta de modelos carregados, suporte a modelos de decisão, `reasoning_effort` (`Rápido`, `Baixo`, `Médio`), serialização para GPU local e extração de blocos `<think>`. |
| **Local (heurístico)** | Execução 100% no navegador (`heuristic-v1`) | Política heurística sem chamadas externas com probabilidades softmax para testes imediatos. |

## Experiência mobile e responsiva

Os jogos se adaptam a desktop, tablet e celular em retrato ou paisagem, com Canvas 2D HiDPI a 60fps, áudio procedural em Web Audio API e três temas persistidos (`Obsidian`, `Carbon` e `Slate Light`).

<p align="center">
  <img src="./docs/screenshots/mobile-portrait.png" alt="Layout mobile retrato do ARCADE. com controles touch" width="320" />
</p>

## Como executar

### Requisitos

- Node.js 20 ou superior.

### Instalação e desenvolvimento

```sh
git clone https://github.com/Joaovsr/arcade.git
cd arcade
npm install
npm run dev
```

Abra o endereço exibido pelo Vite (padrão `http://localhost:5173`). Para usar o celular como controle, mantenha computador e celular no mesmo Wi-Fi e clique em **Celular** no topo da tela.

### Configurar OpenAI, Gemini e LM Studio

Copie `.env.example` para `.env.local` na raiz do projeto:

```sh
cp .env.example .env.local
```

Edite `.env.local` com as suas chaves (o arquivo é ignorado pelo Git):

```env
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-6.1-terra
GEMINI_API_KEY=AIza...
GEMINI_DECISIONS_MODEL=gemini-decision-1
LM_STUDIO_URL=http://127.0.0.1:1234
LM_STUDIO_MODEL=
```

### Scripts disponíveis

| Comando | Ação |
| --- | --- |
| `npm run dev` | Inicia o servidor Vite exposto na rede local com proxy de IA (`/api/ai/*`) e relay do controle remoto (`/api/remote/*`). |
| `npm run build` | Executa `tsc -b` e gera o bundle de produção em `dist/` com carregamento preguiçoso por tela. |
| `npm run preview` | Serve `dist/` na rede local com os mesmos middlewares de IA e controle remoto. |
| `npm run typecheck` | Executa checagem estrita de tipos (`tsc --noEmit`). |
| `npm test` | Roda a suíte Vitest (7 arquivos, 76 testes de motores, prompts, relay remoto, persistência e IA). |

## Arquitetura

```text
server/
├── openaiProxy.ts          # Middleware Vite: OpenAI Decisions, Gemini Decisions, Responses e LM Studio
├── remoteRelay.ts          # Relay WebSocket local (/api/remote/ws) e descoberta de IP LAN (/api/remote/info)
└── __tests__/              # Testes de prompts e do relay WebSocket

src/
├── platform/               # Tipos compartilhados, storage por jogo, transporte de IA, protocolo e cliente remoto
├── engine/                 # Motor puro do Tetris Guideline (zero dependência de React ou DOM)
├── ai/                     # Controlador de IA, gerador de jogadas e heurística do Tetris
├── games/
│   ├── registry.ts         # Catálogo de jogos disponíveis e próximos títulos
│   ├── tetris/             # Tela preguiçosa do Tetris
│   ├── snake/              # Motor, renderizador, planejador de rotas, IA, controles e tela do Snake
│   └── breakout/           # Motor, renderizador, planejador de rebotes, IA, controles e tela do Breakout
├── input/                  # KeyboardController (DAS/ARR), TouchController e rótulos de tecla
├── audio/                  # AudioEngine procedural em Web Audio API
├── renderer/               # BoardRenderer, Tetromino, GhostPiece e ParticleSystem (Canvas 2D)
├── storage/                # Validação de borda e persistência em localStorage
├── styles/                 # tokens.css (3 temas) e global.css (layouts desktop, mobile e gamepad remoto)
└── components/             # HomeView, GameHeader, GameLayout, AiLogPanel, SettingsDialog,
                            # RemoteConnectDialog, RemoteControllerView e Icons
```

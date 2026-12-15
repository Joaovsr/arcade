# ARCADE.

Jogue **Tetris**, **Snake**, **Breakout**, **Rali Neon**, **Fusão 2048** e **Órbita** no navegador. Use o teclado, a tela sensível ao toque ou um celular conectado pelo QR code. Cada jogo salva seu próprio recorde no dispositivo.

![Interface desktop do ARCADE.](./docs/screenshots/desktop-gameplay.png)

## Jogos disponíveis

- **Tetris**: motor padrão Guideline em grade `10 × 20` com gerador justo 7-bag, rotação SRS com wall kicks completos para `I` e `JLSTZ`, lock delay de `500 ms` (15 resets), Hold, Ghost Piece, Combo consecutivo e Back-to-Back Tetris.
- **Snake**: grade `18 × 18` com controles responsivos no teclado, toque e swipe, além de agente de IA que planeja rotas completas até a maçã evitando colisões.
- **Breakout**: arena clássica de quebra de tijolos com física de rebote por ângulo de impacto na raquete, múltiplas fases, vidas, arraste direto na tela ou no trackpad remoto e agente de IA por jogada de rebote.
- **Rali Neon** (`#/pong`). Use ← e → para mover a raquete e Espaço para sacar. Mova a raquete ao rebater para aplicar efeito. Passar pelo portal dourado dobra os pontos do lance. Vence quem chega a 9.
- **Fusão 2048** (`#/2048`). Use as setas ou deslize para juntar números iguais. O painel mostra a próxima peça. Fusões em jogadas consecutivas multiplicam a pontuação. Forme 2048 para vencer.
- **Órbita** (`#/invaders`). Mova a nave com ← e → e segure Espaço para disparar. Os pulsos dos drones destroem segmentos dos escudos. Elimine a onda para restaurá-los.
- **Página inicial** (`#/`). Escolha um jogo ou abra seu painel de IA. Os jogos anteriores continuam em `#/tetris`, `#/snake` e `#/breakout`.

## Controle no celular via QR code

O botão **Celular** no cabeçalho abre um modal com QR code na rede Wi-Fi local. Ao escanear com a câmera do celular, sem instalar nenhum app, o navegador abre um gamepad adaptado automaticamente ao jogo ativo no computador:

- **Controles por jogo**. Use os botões de movimento, giro, Hold e Drop no Tetris. Deslize para jogar Snake e Fusão 2048. No Breakout, no Rali Neon e em Órbita, arraste para mover e toque no botão central para lançar ou disparar.
- **Controle total da sessão**: escolha de jogo, início, pausa, reinício e retorno à tela inicial direto pelo celular.
- **Experiência mobile dedicada**: layout em `100dvh` com `env(safe-area-inset-*)`, Screen Wake Lock para manter a tela acesa e vibração tátil sincronizada com eventos da partida.
- **Baixa latência em rede local**: relay WebSocket dedicado em `/api/remote/ws` com detecção automática dos IPs Wi-Fi em `/api/remote/info`.

## Agente de IA em tempo real

O botão **IA** abre o painel de decisões. No Rali Neon, na Fusão 2048 e em Órbita, o provedor inicial é **Local**. Use **1 jogada** para experimentar uma decisão ou **Ativar IA** para jogar em sequência. Ao selecionar um provedor externo, cada decisão pode gerar uma chamada cobrada pelo provedor.

Em **Por turnos** (padrão), o jogo espera a decisão para que a peça, a cobra ou a bola permaneça na posição analisada. Em **Tempo real**, o jogo continua durante a consulta e a resposta pode chegar tarde. Troque de modo em **IA → Ajustes**. Ao ativar a IA, os ajustes se recolhem para dar espaço ao histórico de jogadas. No celular, o painel compacto fica abaixo ou ao lado do tabuleiro.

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
| `npm test` | Roda a suíte Vitest (motores, prompts, relay remoto, persistência, controles e IA). |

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
│   ├── registry.ts         # Catálogo de jogos disponíveis
│   ├── tetris/             # Tela preguiçosa do Tetris
│   ├── snake/              # Motor, renderizador, planejador de rotas, IA, controles e tela do Snake
│   ├── arcade/             # Rali Neon, Fusão 2048, Órbita, painel de jogo e decisões de IA
│   └── breakout/           # Motor, renderizador, planejador de rebotes, IA, controles e tela do Breakout
├── input/                  # KeyboardController (DAS/ARR), TouchController e rótulos de tecla
├── audio/                  # AudioEngine procedural em Web Audio API
├── renderer/               # BoardRenderer, Tetromino, GhostPiece e ParticleSystem (Canvas 2D)
├── storage/                # Validação de borda e persistência em localStorage
├── styles/                 # tokens.css (3 temas) e global.css (layouts desktop, mobile e gamepad remoto)
└── components/             # HomeView, GameHeader, GameLayout, AiLogPanel, SettingsDialog,
                            # RemoteConnectDialog, RemoteControllerView e Icons
```

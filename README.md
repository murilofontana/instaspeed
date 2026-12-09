# InstaSpeed

Extensão Chrome (Manifest V3) leve, sem dependências e **exclusiva para o Instagram** (`instagram.com` / `www.instagram.com`) — controla a velocidade de Stories, Reels e Feed sem interferir em players nativos do YouTube, X/Twitter ou qualquer outro site.

## Por que existe?

Extensões globais de velocidade injetam scripts em todos os sites e frequentemente sobrescrevem os controles nativos do YouTube, X/Twitter e outros players. O **InstaSpeed** restringe o `manifest.json` apenas ao Instagram e aplica um motor específico para evitar bugs comuns nos Stories (reciclagem de `<video>`, resets de `playbackRate`, conflito com React e atalhos disparando ao digitar respostas).

## Recursos

- **Exclusivo para o Instagram:** `content_scripts` injetados apenas em `https://www.instagram.com/*` e `https://instagram.com/*`.
- **Motor estável para Stories:**
  - Escuta eventos de mídia na fase de captura (`play`, `playing`, `loadedmetadata`, `ratechange`, `emptied`, etc.) + `MutationObserver` leve.
  - Reaplica `playbackRate` e `defaultPlaybackRate` quando o Instagram troca ou recicla o mesmo elemento `<video>` entre stories.
  - Rate-limiter por elemento para evitar loops caso algum script tente sobrescrever a velocidade repetidamente.
  - Preserva o tom da voz (`preservesPitch`) configurável.
- **UI isolada em Shadow DOM:** controle flutuante discreto e arrastável fora da árvore React do Instagram — não bloqueia cliques/stickers e não pisca ao alternar entre stories de foto e vídeo.
- **Escopo configurável:** **Todo o Instagram** (Stories, Reels e Feed) ou **Apenas Stories** (`/stories/*`), restaurando `1x` automaticamente fora do escopo.
- **Atalhos seguros** (automaticamente bloqueados ao digitar respostas nos stories, comentários ou DMs):
  - `S` — diminuir velocidade
  - `D` — aumentar velocidade
  - `R` — alternar entre `1x` e a última velocidade acelerada
  - `V` — mostrar/ocultar o controle flutuante na tela

## Como instalar no Chrome

1. Clone este repositório (ou baixe o ZIP e extraia):
   ```bash
   git clone https://github.com/murilofontana/instaspeed.git
   ```
2. Abra `chrome://extensions` no Chrome.
3. Ative o **Modo do desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `extension/`.
5. Recarregue a aba do Instagram se ela já estiver aberta.

## Estrutura

```text
extension/
  manifest.json      # MV3 restrito a instagram.com
  background.js      # Service worker (badge e inicialização)
  content.js         # Motor de velocidade, detecção SPA, atalhos e pill em Shadow DOM
  popup.html/css/js  # Popup da extensão
  shared/core.js     # Lógica pura compartilhada
  icons/             # Ícones PNG (16, 48, 128)
tests/
  instaspeed.test.mjs
```

## Testes

Requer Node.js 20+ (sem dependências externas):

```bash
node --test tests/instaspeed.test.mjs
```

## Licença

[MIT](LICENSE)

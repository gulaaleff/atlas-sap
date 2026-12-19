# Arquitetura do Atlas SAP

Site estático, sem build e sem dependências. Roda direto no GitHub Pages e pode ser instalado como app (PWA).

## Estrutura de pastas

```
atlas-sap/
├── index.html              página única; carrega os scripts na ordem abaixo
├── atlas-sap-logo.svg      logo (também usado como ícone da aba)
├── manifest.webmanifest    nome, cores e ícones do app instalado
├── sw.js                   service worker: cache dos arquivos para abrir offline
├── .nojekyll               evita processamento do GitHub Pages
├── icons/                  ícones do app (192 e 512 px, comuns e maskable, apple-touch-icon)
├── assets/
│   ├── style.css           tema claro e escuro, layout
│   ├── i18n.js             textos de interface (PT, EN, ES), novidades (CHANGES) e logo
│   ├── sync.js             sincronização opcional por e-mail (Cloudflare Workers + D1)
│   └── app.js              estado, navegação e telas
├── api/                    backend opcional de sincronização (Cloudflare Workers + D1)
│   ├── wrangler.toml       configuração do Worker, D1 e variáveis
│   ├── migrations/         migrations SQL do D1 (users, auth_codes, sessions, progress, rate_limits)
│   └── src/                endpoints REST, criptografia Web Crypto e adapter de e-mail
├── content/
│   ├── _init.js            cria os registros MOD e CORE
│   ├── catalog.js          módulos abertos e bloqueados, outras soluções, trilhas
│   ├── glossary.js         glossário trilíngue
│   ├── sources.js          fontes oficiais por módulo
│   ├── core.<idioma>.js    mapa de integração global
│   └── <módulo>.<idioma>.js  conteúdo de cada módulo (sd, mm, fi, co)
├── docs/                   documentação do projeto
├── CHANGELOG.md
└── README.md
```

## Molde de um módulo

Cada arquivo `content/<módulo>.<idioma>.js` preenche `MOD.<módulo>.<idioma>` com:

| Campo | Conteúdo |
| --- | --- |
| `name`, `short`, `lead` | Título, nome curto e resumo |
| `CHAPTERS` | 8 capítulos: `id`, `t`, `guide` (pergunta-guia), `body` (HTML), `arch`, `acts` (2 questões), `reflect`, e opcionalmente `widget:'flow'`, `flowKey`, `order:true` |
| `FLOWS` | Cenários de fluxo com passos (`ctrl`, `integ`, `effect`, `arch`) |
| `ORDER` | Sequência correta para o jogo de montar o fluxo |
| `THEMES` | 6 temas com 4 perguntas cada (`q`, `o`, `a` = índice da correta, `w` = explicação) |
| `INTEG` | 8 integrações do módulo (`dir`, `step`, `what`, `varies`) |
| `CARDS` | Cartões de revisão com `id` único no site |
| `CHALLENGE` | Desafio de arquiteto com 4 opções pontuadas de 0 a 3 |
| `TERMS` | Termos do glossário por capítulo |

Os três idiomas precisam ter a mesma estrutura: mesmos `id`, mesma quantidade de itens e mesmos índices de resposta.

## Como abrir um módulo novo (ex.: PP)

1. Criar `content/pp.pt.js`, `pp.en.js` e `pp.es.js` no molde acima.
2. Incluir os três arquivos no `index.html`, antes de `assets/i18n.js`.
3. Em `content/catalog.js`, mudar o PP para `open:true` e incluir `'pp'` em `OPEN_MODS`.
4. Incluir as fontes em `content/sources.js` e os termos novos em `content/glossary.js`.
5. Incluir os três arquivos novos na lista `CORE` de `sw.js`, para o módulo abrir offline.
6. Registrar a versão MINOR conforme `docs/VERSIONAMENTO.md`, trocando também a `VERSION` de `sw.js`.

## Progresso

Fica no `localStorage` do navegador, chave `atlas-sap-v1`. O app instalado pelo navegador usa o mesmo armazenamento do site naquele navegador. Chaves de capítulo e quiz levam o prefixo do módulo (`mm:anatomia`). O uso continua 100% offline-first e sem login obrigatório.

Quando `window.ATLAS_SYNC_API` está configurada, o módulo opcional `assets/sync.js` sincroniza o progresso com a API em `api/` (Cloudflare Workers + D1) usando e-mail e código de 6 dígitos. O token de sessão e metadados de revisão ficam em chave separada (`atlas-sap-sync`), com merge determinístico no primeiro login e em conflitos (`409 Conflict`).

## App instalável (PWA)

| Peça | Função |
| --- | --- |
| `manifest.webmanifest` | Nome, ícones, cor do tema e abertura em janela própria (`display: standalone`), começando em `#painel` |
| `sw.js` | Na instalação, guarda em cache os arquivos da lista `CORE`. A página sempre tenta a rede primeiro e usa o cache só sem internet; os demais arquivos e as fontes saem do cache e são atualizados em segundo plano |
| `index.html` | Liga o manifesto e registra o `sw.js` só em contexto seguro (HTTPS ou localhost). Onde service worker não é permitido, como no artefato do Claude, o site funciona como página comum |

Cada versão gera um cache com nome próprio (`atlas-sap-<VERSION>`), e o cache da versão anterior é apagado na ativação. Arquivo novo que não entrar em `CORE` ainda funciona online, mas não abre offline até ser acessado uma vez.

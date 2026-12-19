# Changelog

Todas as mudanças relevantes do Atlas SAP ficam neste arquivo.

O formato segue o [Keep a Changelog 1.1.0](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [Versionamento Semântico 2.0.0](https://semver.org/lang/pt-BR/). Regras do projeto em [docs/VERSIONAMENTO.md](docs/VERSIONAMENTO.md).

## [Não publicado]

## [1.2.0] - 2026-12-19

### Adicionado
- Sincronização opcional de progresso entre dispositivos via e-mail (código de 6 dígitos), usando Cloudflare Workers + D1 (`api/`).
- Seção de conta e status de sincronização na página **Como usar** (entrar, sincronizar agora, status online/offline/conflito resolvido e sair), mantendo o uso 100% offline-first sem exigir conta.
- Mesclagem determinística automática no primeiro login e em conflitos de revisão (`409`), preservando XP máximo, dias, capítulos, notas, quizzes, desafios e cartões mais avançados.

## [1.1.1] - 2026-12-18

### Adicionado
- Validação automática (`scripts/validate.js` e workflow `.github/workflows/validate.yml`) que confere paridade PT/EN/ES, IDs únicos de cartões, referências do glossário, sincronia de versão e lista `CORE` do `sw.js`.

### Corrigido
- Data do dia (`today()`) passa a usar o horário local do dispositivo em vez de UTC, evitando registrar estudo após as 21h (UTC-3) no dia seguinte.
- No Desafio de arquiteto, as opções agora aparecem em ordem embaralhada fixa e o XP é concedido apenas na primeira resposta de cada módulo (refazer não gera XP repetido). Progresso antigo é preservado automaticamente.
- Removidas chaves duplicadas e sobras do protótipo em `assets/i18n.js` (PT, EN e ES).

## [1.1.0] - 2026-11-30

### Adicionado
- Instalação como aplicativo (PWA): `manifest.webmanifest`, ícones em `icons/` (192 e 512 px, comuns e maskable, mais apple-touch-icon) e cor do tema na barra do sistema. No Chrome do Android ou do computador: menu ⋮ > **Instalar app**.
- Service worker (`sw.js`) com cache dos arquivos do site: depois do primeiro acesso, o Atlas abre sem internet.
- Entrada da versão na página Novidades, em PT, EN e ES.

### Alterado
- Versão publicada primeiro como 1.0.2 e renumerada para 1.1.0 em 2026-12-01: app instalável é funcionalidade nova (MINOR), conforme `docs/VERSIONAMENTO.md`. As correções previstas para a 1.0.2 passam para a 1.1.1.
- `docs/VERSIONAMENTO.md` e `docs/ARQUITETURA.md` incluem o cuidado com o cache do app (constante `VERSION` em `sw.js`).

## [1.0.1] - 2026-10-21

Primeira versão publicada do site.

### Adicionado
- Módulos MM, FI e CO completos, cada um com 8 capítulos, atividades, quiz em 6 temas, integrações, fluxos clicáveis, cartões de revisão e desafio de arquiteto, em português, inglês e espanhol.
- Aba única **Módulos** com seletor e troca rápida entre módulos.
- PP, QM, PM e PS exibidos como bloqueados (em breve).
- Seção **Outras soluções SAP** com EWM, TM, SuccessFactors, Ariba, Concur, Fieldglass, IBP, SAP Analytics Cloud, BTP, Signavio, Datasphere e DRC, bloqueadas.
- Glossário com 102 termos e filtro por módulo.
- Fontes oficiais por módulo no fim de cada capítulo.
- Número da versão no rodapé.
- Diretrizes de versionamento (`docs/VERSIONAMENTO.md`).

### Alterado
- Cartões de revisão e desafios passam a cobrir todos os módulos abertos.
- Painel mostra o progresso de cada módulo e sugere o próximo capítulo do módulo atual.
- Opções das perguntas aparecem em ordem embaralhada fixa.
- Código separado em arquivos: conteúdo em `content/`, interface em `assets/`.

### Corrigido
- Progresso salvo no protótipo (só SD) é migrado automaticamente para o novo formato.

## Histórico do protótipo

- **0.3** (2026-10-21): idiomas PT, EN e ES, glossário trilíngue, logo, créditos e página de Novidades.
- **0.2** (2026-10-21): módulo SD em três modos (Estudo, Revisão, Integrações).
- **0.1** (2026-10-21): primeiro protótipo com painel, trilhas, mapa, módulo SD, cartões e desafio.

[Não publicado]: https://github.com/
[1.1.0]: https://github.com/
[1.0.1]: https://github.com/

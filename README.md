# Atlas SAP

Trilha pessoal de estudo do ERP SAP com visão de arquiteto: como cada módulo funciona, que documentos e controles usa, onde integra com os outros e onde o padrão tem limites. Conteúdo em português, inglês e espanhol, baseado em fontes oficiais da SAP.

**Versão atual:** 1.1.0 · [Changelog](CHANGELOG.md) · [Regras de versionamento](docs/VERSIONAMENTO.md) · [Arquitetura](docs/ARQUITETURA.md)

**Site:** https://gulaaleff.github.io/atlas-sap/

## O que tem

| Seção | O que faz |
| --- | --- |
| Painel | Sessão do dia (revisão, capítulo do módulo atual, desafio), sequência de dias, nível, XP e progresso por módulo |
| Trilhas | As 6 trilhas e as páginas previstas |
| Mapa de integração | Visão global: clique numa solução para ver com quem ela troca dados |
| Módulos | Seletor com SD, MM, FI e CO abertos; PP, QM, PM, PS e outras soluções SAP bloqueadas |
| Página do módulo | **Estudo** (8 capítulos com pergunta-guia e atividades), **Revisão** (quiz em 6 temas) e **Integrações** (só do módulo) |
| Revisão | Cartões com repetição espaçada de todos os módulos |
| Desafio | Um caso de cliente por módulo, com quatro desenhos avaliados |
| Glossário | 102 termos SAP em PT, EN e ES, com busca e filtro por módulo |
| Novidades | Histórico de versões; a versão nova aparece em destaque na primeira visita |
| Como usar | Rotina diária e semanal e a base de cada técnica de estudo |

O progresso fica salvo no navegador. Em outro dispositivo, começa do zero.

## Instalar como app

O site é um PWA desde a 1.1.0: pode ser instalado e abre sem internet depois do primeiro acesso.

- **Android:** abra o site no Chrome e toque em ⋮ > **Instalar app**.
- **Computador:** no Chrome ou no Edge, use o ícone de instalar na barra de endereço ou o menu > **Instalar Atlas SAP**.
- **Claude Desktop:** o Atlas também está publicado como artefato do Claude, que pode ser instalado como app no Windows ou no Mac. Ali o modo offline não funciona, e o progresso é separado do site.

O app instalado usa o mesmo progresso do navegador em que foi instalado. Entre aparelhos, o progresso continua separado.

## Publicação

O site é publicado pelo GitHub Pages a partir da branch `main`, pasta raiz. Não há build: qualquer mudança enviada para `main` vai ao ar em alguns minutos. Como o app guarda os arquivos em cache, toda versão nova precisa trocar a constante `VERSION` em `sw.js`; sem isso, quem já instalou continua vendo a versão antiga.

Repositório público (GitHub Free): o código fica visível, e o `index.html` tem `noindex` para buscadores não listarem o site.

## Documentação

- [docs/VERSIONAMENTO.md](docs/VERSIONAMENTO.md): quando mudar MAJOR, MINOR ou PATCH, tamanho das versões, complexidade e checklist
- [docs/ARQUITETURA.md](docs/ARQUITETURA.md): estrutura de pastas, molde de um módulo e como abrir um módulo novo
- [docs/LEVANTAMENTO.md](docs/LEVANTAMENTO.md): objetivo, fontes, estrutura e decisões do projeto

---

Criado por Aleff Gulá e Claudinho Opus Claude.

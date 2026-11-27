---
sketch: 027-phase-12.6-designed-screens
name: phase-12.6-designed-screens
phase: "12.6"
question: "As telas novas da grade de publicações no perfil — a grade de três por linha (medidas no celular e no desktop, o esqueleto, a linha de carregando mais, os erros e uma ou duas publicações), os tipos de tile (foto, carrossel, vídeo, texto na cor da marca, link, arquivo e o tile só do autor com Processando e Falha no vídeo, com o glifo e o foco sobre qualquer foto e sob o Amarelo), o bloco Siga para ver as publicações, a célula Publicações da linha de contagens (com cadeado, sozinha para o administrador, em esqueleto), os vazios do dono e do visitante e a página inteira do perfil — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 37 quadros em sete grupos; aprovação pendente (só o Igor escreve a linha `approved`)."
screens:
  - grade-390-e-320
  - grade-desktop-680
  - grade-esqueleto-inicial
  - grade-carregando-mais
  - grade-erros
  - grade-uma-ou-duas
  - tiles-foto-carrossel-video
  - tiles-glifo-sobre-fotos-extremas
  - tile-texto-curto-e-longo
  - tile-texto-sob-cada-marca
  - tile-link-e-arquivo
  - tile-processando-e-falha
  - tile-foco-e-toque
  - bloqueio-desconhecido
  - bloqueio-desconhecido-320
  - bloqueio-quem-bloqueou
  - bloqueio-seguir-e-atualizar
  - bloqueio-falha-ao-seguir
  - contagens-tres-celulas
  - contagens-administrador
  - contagens-esqueleto-e-erro
  - contagens-bloqueada
  - vazio-dono
  - vazio-visitante
  - perfil-membro-390
  - perfil-membro-320
  - perfil-administrador
  - perfil-outro-membro-aberto
  - perfil-outro-membro-bloqueado
  - perfil-social-desligada
  - perfil-desktop-680
  - matriz-quem-ve-o-que
  - leitor-de-tela-fase-12-6
  - alternativa-a-ui-1-texto-branco
  - alternativa-a-ui-4-glifo-do-carrossel
  - alternativa-a-ui-11-ordem-da-celula
  - defaults-a-confirmar-fase-12-6
status: approved
approved: true
approved_by: Igor (recorded by Claude on Igor's instruction)
approved_at: 2026-11-27
approval_kind: provisional
changes_requested: []
winner: null
tags: [phase-12.6, design-review, D-33, D-365, D-417, UI-04, profile-grid, social, feed]
---

# Sketch 027: Fase 12.6 — Grade de publicações no perfil (portão de revisão D-33 / D-365 / D-417 / UI-04)

## Design Question

Hoje o perfil de uma pessoa mostra o cabeçalho, as contagens de seguidores e o que a Fase 12 acrescentou, mas **não mostra o que a pessoa publicou**
(a D-471 dizia que não havia feed no perfil). A Fase 12.6 inverte isso: o perfil passa a ter uma **grade de miniaturas quadradas, três por linha**, com
as publicações da pessoa, e a célula **Publicações** na linha de contagens (D-897 a D-910; o print do Instagram em
`.planning/phases/12.6-grade-de-publicacoes-no-perfil/reference-instagram-profile.png`). O protótipo do time de design tem uma grade de perfil
(`ProfileGrid`) que nunca foi portada, mas não tem os tiles de carrossel, vídeo, texto, processando e falha, nem o bloco de bloqueio, nem os vazios;
essas superfícies são **[designed]** e, pelas regras D-33, D-365 e D-417, precisam ser desenhadas e revisadas **antes de codar** (UI-04). São sete grupos:

- G1 · A grade: medidas, carregando, paginando e falhando (6 quadros)
- G2 · Os tipos de tile (7 quadros)
- G3 · O bloco “Siga para ver as publicações” (5 quadros)
- G4 · A célula “Publicações” e a linha de contagens (4 quadros)
- G5 · Quando não há publicação (2 quadros)
- G6 · A página inteira do perfil (7 quadros)
- G7 · Notas e alternativas para você decidir (6 quadros)

A pergunta de design: tudo isso lê como a linguagem do protótipo (fundo `#f5f7fb` com cartões brancos, raios de 12px, alvos de 44px, a escala 12 / 14 / 16
com pesos 400 / 700 e **uma** cor de destaque, a marca do tenant), em claro e escuro, sob qualquer marca (inclusive o **Amarelo claro**, onde o branco
falha, e o Marinho escuro), em 320 e 390px? A Fase 12.6 não declara token, cor, fonte, tamanho, peso, biblioteca nem dependência nova; o desenho só combina as
primitivas já entregues e os sete glifos do UI-SPEC.

## How to View

```
open .planning/sketches/027-phase-12.6-designed-screens/index.html
```

**Um arquivo, zero rede.** Sem build, sem framework, sem script remoto e sem imagem real (os gradientes são fotos simuladas). O arquivo abre offline. É um
artefato de revisão sob `.planning/`: nenhum código de aplicação o importa, empacota ou referencia.

Controles no topo (chrome do mockup, fora do produto): tema claro e escuro, as marcas de tenant (Azul, Verde, Coral, **Amarelo claro** e **Marinho escuro**)
e a largura 390 ou 320px. Dois quadros têm interação de verdade: `bloqueio-seguir-e-atualizar` (toque em Seguir: esqueleto, depois a grade com o foco no
título) e `grade-carregando-mais` (simula a próxima página). A grade responde a Tab com o anel de foco do produto. São **37 quadros** e a lista `screens:` do
topo deste arquivo é igual aos quadros desenhados, na ordem da página. Nomes, textos, números e datas são fictícios (o relógio é sexta-feira, 27 de novembro de 2026).

## O que olhar, em que ordem

1. **A grade (G1).** `grade-390-e-320` e `grade-desktop-680`: três por linha, vão fino, sem nada escrito por cima. O tile de texto cabe em quatro linhas em 105px?
2. **O texto do tile sob cada marca (G2).** `tile-texto-sob-cada-marca` e, no G7, `alternativa-a-ui-1-texto-branco`: o preset Amarelo claro é o caso difícil.
   O padrão desenhado usa a tinta que a marca declara (escura no Amarelo), não o branco que a D-906 cita. É a única decisão em que o UI-SPEC leu uma decisão travada
   de outro jeito, por isso está listada primeiro.
3. **Os outros tiles (G2).** `tiles-foto-carrossel-video`, `tiles-glifo-sobre-fotos-extremas`, `tile-link-e-arquivo`, `tile-processando-e-falha` e `tile-foco-e-toque`.
4. **O bloco de bloqueio (G3), o que mais pesa para privacidade.** `bloqueio-desconhecido`, `bloqueio-quem-bloqueou` e `bloqueio-seguir-e-atualizar`: o desconhecido não
   aprende nada além do autor, e há dois Seguir de marca na mesma tela (A-UI-8).
5. **A linha de contagens (G4).** `contagens-tres-celulas`, `contagens-administrador` e `contagens-bloqueada`.
6. **A página inteira (G6).** `perfil-membro-390`, `perfil-administrador` e `perfil-outro-membro-bloqueado`: a ordem da D-899 e os 16px entre contagens e grade.
7. **Por último, `defaults-a-confirmar-fase-12-6`:** as 18 suposições com o que está desenhado, a alternativa e o custo de trocar. Responda cada linha com "manter"
   ou "trocar". `matriz-quem-ve-o-que` e `leitor-de-tela-fase-12-6` são notas de leitura; não pedem aprovação de pixel.

## Achados do próprio desenho (para os planos 07 a 10)

- **O anel de foco não pode ser a sombra interna do tile.** A foto do tile é um filho posicionado por cima e cobre a sombra interna do pai, então o anel duplo
  (2px branco por fora, 2px preto por dentro) só aparecia no tile de texto. No sketch ele é desenhado por uma camada por cima (`::after` com `inset: 0`, sem eventos
  de ponteiro). Na implementação o tile precisa do mesmo cuidado: o anel é uma camada sobre a imagem, não um `ring-inset` no `Link`.
- **Contagem grande.** O `formatFollowCount` entregue só vira compacto a partir de 10.000 (12.345 vira "12 mil"; 3.400 e 1.002 ficam por extenso). O quadro
  `contagens-tres-celulas` mostra exatamente isso. Uma célula de "12 mil" cabe com folga em 105px.
- **Sem cabeçalho visível no `/perfil`.** O UI-SPEC diz que `/perfil` só tem o `h1` para leitor de tela e o nome do cabeçalho, então os quadros do perfil próprio
  não desenham um título de página; `/membros/[id]` mantém o cabeçalho com a seta de voltar.

## O que este sketch não prova

Nenhuma medida real de celular (o dispositivo e o anel de foco no VoiceOver e no TalkBack são provas suas, ver `leitor-de-tela-fase-12-6`), nenhuma foto real,
nenhuma largura entre 320 e 390 além das duas pedidas e nenhuma rolagem longa com 200 tiles (é um teste do plano, não um desenho). A linha `approved:` acima
só o Igor escreve.

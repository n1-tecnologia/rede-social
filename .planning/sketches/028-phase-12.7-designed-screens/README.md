---
sketch: 028-phase-12.7-designed-screens
name: phase-12.7-designed-screens
phase: "12.7"
question: "As telas novas de fixar publicações no próprio perfil — a linha Fixar no perfil e Desafixar do perfil na folha do menu da publicação (nos dois textos, em 320 e 390px, claro e escuro, gravando, depois de uma falha e as folhas em que a linha não existe), os avisos de fixada, desafixada, do limite (na cor da marca, sob o Amarelo claro e o Marinho escuro) e de falha, o limite em quatro passos, o tile fixado de cada tipo com o chip no canto de cima à esquerda (com e sem o chip da direita, sobre foto branca, preta e cheia, sob as cinco marcas, com a legenda de 1, 3 e 2.000 caracteres e com o foco e o toque) e a grade com as fixadas primeiro (de zero a três, a releitura depois de escrever, a fixada que quem olha não abre e o bloco de bloqueio) — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 34 quadros em seis grupos, com duas demonstrações interativas; aprovação pendente (só o Igor escreve a linha `approved`)."
screens:
  - menu-fixar-390
  - menu-desafixar-390
  - menu-320-rotulo-quebra
  - menu-escuro-fixar-e-desafixar
  - menu-linha-gravando-e-falha
  - menu-sem-a-linha
  - aviso-fixada-e-desafixada
  - aviso-limite-390
  - aviso-limite-320
  - aviso-falha-fixar-e-desafixar
  - fluxo-limite-e-desafixar
  - demo-1-menu-e-aviso
  - tile-fixado-cada-tipo-105
  - tile-fixado-129-e-coluna-680
  - tile-fixado-chip-sobre-fotos-extremas
  - tile-fixado-sob-cada-marca
  - tile-fixado-texto-320-360-390
  - tile-fixado-foco-e-toque
  - grade-0-a-3-fixadas-390-e-320
  - grade-0-a-3-fixadas-coluna-680
  - grade-tres-fixadas-e-as-novas-390
  - grade-releitura-sequencia
  - demo-2-releitura-apos-escrita
  - grade-post-que-o-visitante-nao-abre
  - grade-bloqueio-sem-fixadas
  - pagina-post-sem-marca-de-fixada
  - matriz-quem-ve-o-que
  - leitor-de-tela-fase-12-7
  - alternativa-a-ui-1-glifo-contorno
  - alternativa-a-ui-3-folha-fica-aberta
  - alternativa-a-ui-6-quatro-linhas
  - alternativa-a-ui-8-divisor
  - a-ui-14-comunidade-trancada
  - defaults-a-confirmar-fase-12-7
status: approved
approved: true
approved_by: Igor (recorded by Claude on Igor's instruction)
approved_at: 2026-11-30
approval_kind: provisional
changes_requested: []
winner: null
tags: [phase-12.7, design-review, D-33, D-365, D-417, UI-04, profile-grid, pinned-posts, social, feed]
---

# Sketch 028: Fase 12.7 — Fixar publicações no próprio perfil (portão de revisão D-33 / D-365 / D-417 / UI-04)

## Design Question

A Fase 12.6 deu ao perfil uma grade de miniaturas quadradas, três por linha, com as publicações da pessoa. A Fase 12.7 (D-911 a D-925) deixa a **autora fixar até três das próprias
publicações** para que elas abram a grade do perfil, a mais recentemente fixada primeiro, como no perfil do Instagram que a 12.6 tomou de referência. O controle é **uma linha
da folha “…” da publicação**, só em `/post/[postId]` e só para quem escreveu (e só quando o servidor diz que pode); o tile fixado ganha **um chip no canto de cima à esquerda**.
O protótipo do time de design não tem controle de fixar nem tile fixado, então essas superfícies são **[designed]** e, pelas regras D-33, D-365 e D-417, precisam ser desenhadas e
revisadas **antes de codar a web** (UI-04): os planos 12.7-06, 12.7-07 e 12.7-08 estão travados nesta aprovação. São seis grupos:

- G1 · A linha de fixar no menu da publicação (6 quadros)
- G2 · Os avisos (6 quadros)
- G3 · O tile fixado (6 quadros)
- G4 · A grade (7 quadros)
- G5 · A página da publicação e as notas (3 quadros)
- G6 · Alternativas e defaults para você decidir (6 quadros)

A pergunta de design: tudo isso lê como a linguagem do protótipo (fundo `#f5f7fb` com cartões brancos, raios de 12px, alvos de 44px, a escala 12 / 14 / 16 com pesos 400 / 700 e
**uma** cor de destaque, a marca do tenant), em claro e escuro, sob qualquer marca (inclusive o **Amarelo claro**, onde o branco falha, e o Marinho escuro), em 320 e 390px? A Fase 12.7
não declara token, cor, fonte, tamanho, peso, biblioteca nem dependência; o desenho só combina as primitivas já entregues (a `BottomSheet` e o `MenuRow`, o toast, o chip de canto do
`ProfilePostTile`) e os dois glifos novos do UI-SPEC, o `Pin` e o `PinOff` do lucide 1.46.0, cuja geometria foi copiada de `node_modules` e não de memória.

## How to View

```
open .planning/sketches/028-phase-12.7-designed-screens/index.html
```

**Um arquivo, zero rede.** Sem build, sem framework, sem script remoto e sem imagem real (os gradientes são fotos simuladas). O arquivo abre offline. É um artefato de revisão sob
`.planning/`: nenhum código de aplicação o importa, empacota ou referencia.

Controles na barra de cima (chrome do mockup, fora do produto): tema claro e escuro, as marcas de tenant (Azul, Verde, Coral, **Amarelo claro** e **Marinho escuro**) e a largura 390
ou 320px. Eles valem para os quadros de um aparelho só; os quadros em par claro e escuro fixam o tema. Dois quadros têm interação de verdade: `demo-1-menu-e-aviso` (abra “…”, toque
na linha e escolha o resultado que o servidor devolve: fixa, desafixa, limite, falha ao fixar, falha ao desafixar) e `demo-2-releitura-apos-escrita` (a releitura da grade depois de
uma escrita, com o esqueleto, a ordem nova e a rolagem levada à seção, e a caixa que mostra a alternativa da A-UI-9). No quadro dos defaults dá para marcar “manter” ou “trocar” em
cada linha e copiar o resumo (nada é gravado). A grade responde a Tab com o anel de foco do produto. São **34 quadros** e a lista `screens:` do topo deste arquivo é igual aos quadros
desenhados, na ordem da página. Nomes, textos, números e datas são fictícios (o relógio é segunda-feira, 30 de novembro de 2026).

## O que olhar, em que ordem

1. **O limite (G2).** `fluxo-limite-e-desafixar` e `demo-1-menu-e-aviso` com “Limite atingido”: a autora com três fixadas toca na quarta, a linha continua à vista e ativa, o servidor
   recusa, a folha fecha, o aviso diz “Você já fixou 3 publicações. Desafixe uma antes.” e nada muda. É a decisão que mais mexe com o que a pessoa sente (A-UI-4, A-UI-5).
2. **Os avisos (G2).** `aviso-limite-390` e `aviso-limite-320` sob o Amarelo claro, o Marinho escuro e o Coral; depois `aviso-fixada-e-desafixada` e `aviso-falha-fixar-e-desafixar`.
3. **A linha do menu (G1).** `menu-fixar-390`, `menu-desafixar-390`, `menu-320-rotulo-quebra`, `menu-linha-gravando-e-falha` e `menu-sem-a-linha`: a ordem Editar, Fixar, Copiar link,
   Excluir (A-UI-2), a linha que não é de perigo e as folhas em que ela não existe.
4. **O tile e o chip (G3).** `tile-fixado-cada-tipo-105`, `tile-fixado-chip-sobre-fotos-extremas`, `tile-fixado-sob-cada-marca`, `tile-fixado-texto-320-360-390` e
   `tile-fixado-foco-e-toque`. O texto fixado (três linhas) é o ponto mais delicado; a colisão que ele evita está desenhada no G6.
5. **A grade (G4).** `grade-0-a-3-fixadas-390-e-320`, `grade-tres-fixadas-e-as-novas-390`, `grade-post-que-o-visitante-nao-abre` e `grade-bloqueio-sem-fixadas` (o ponto de
   privacidade: nada de nenhuma fixada atrás do bloco e nenhum vão para quem não abre uma delas), e `demo-2-releitura-apos-escrita`.
6. **Por último, os defaults (G6).** `defaults-a-confirmar-fase-12-7`: as dezesseis suposições com o que está desenhado, a alternativa e o custo de trocar; responda cada uma com
   “manter” ou “trocar”. As alternativas desenhadas são a A-UI-1 (glifo de contorno), a A-UI-3 (a folha fica aberta), a A-UI-6 (quatro linhas sob o chip, a colisão honesta), a A-UI-8
   (divisor) e a A-UI-14 (comunidade trancada). `matriz-quem-ve-o-que` e `leitor-de-tela-fase-12-7` são notas de leitura; não pedem aprovação de pixel.

## Achados do próprio desenho (para os planos 12.7-06, 12.7-07 e 12.7-08)

Medidas feitas com o Chrome sem cabeça sobre o próprio arquivo; **a Manrope não está instalada nesta máquina**, então as larguras de texto usam a fonte de reserva do sistema (a
Manrope é um pouco mais larga: onde um número depende do texto, ele pode mudar uma palavra de linha). As razões de contraste são calculadas pelo gerador, não medidas em tela.

- **O rótulo não quebra a 320px em tamanho normal.** “Desafixar do perfil” mede cerca de 127px de texto para uns 232px livres na linha (folha de 288px de conteúdo, menos 24px de
  `px-3`, menos 20px de glifo e 12px de `gap-3`). A linha tem exatamente 44px (o `text-sm` entrega a entrelinha de 20px). A quebra só aparece com texto do sistema perto do dobro
  (o rótulo quebra a partir de 27,5px, cerca de 196% dos 14px). O `min-w-0 break-words` do `MenuRow` é uma proteção, não um estado visível em 320px: o teste do plano 06 que quiser
  ver a quebra precisa aumentar o texto, não confiar na largura. A entrelinha do `MenuRow` tem que ser relativa (a razão de 1,4286 do `text-sm`), e não 20px fixos, para o 200% crescer.
- **O tile de texto fixado, em números (UI-D-915).** Com `pt-8 pb-2`, três linhas e a caixa flex centralizando, a caixa da primeira linha começa em y 33,1 a 320px (tile de
  105,33px; o UI-SPEC diz y≈33), y 39,8 a 360px, y 44,7 a 390px e y 51,4 a 430px, contra um chip que termina em y 32: folga de 1,1 / 7,8 / 12,7 / 19,4px de caixa de linha (a tinta
  do texto começa uns 3px abaixo da caixa). Só uma legenda que enche as três linhas chega perto: com 1 ou 3 caracteres ela fica centralizada em y 54,1 a 320px. **O UI-SPEC não diz
  qual é o espaçamento lateral** (“`pt-8 pb-2` em vez de `p-2`”): o sketch mantém os 8px laterais de hoje (`px-2 pt-8 pb-2`); sem eles o texto encostaria nas bordas do tile. O plano 06 precisa
  escrever `px-2 pt-8 pb-2` e voltar a `md:p-4` (de `md` em diante o tile fica como está).
- **O que as três linhas custam em texto.** A 320px o tile fixado mostra de 24 a 37 caracteres (conforme as palavras) contra 37 a 51 das quatro linhas de hoje, uns 27% a menos.
  A legenda inteira continua no nome acessível (o limite de 120 caracteres vale para os dois).
- **A colisão das quatro linhas é real e some só perto de 148px de tile.** Com quatro linhas e `p-2`, a primeira linha começa em y 10,5 (320px), 22,3 (390px) e 28,9 (430px) e invade o chip
  (que ocupa y 8 a 32 e x 8 a 32) em 21,5 / 9,7 / 3,1px: o quadro `alternativa-a-ui-6-quatro-linhas` desenha isso sem esconder. A invasão só some quando o tile passa de uns 148px
  (um celular de uns 450px, ou o desktop). A regra do UI-SPEC é por ponto de quebra (`md`, 768px), não por tamanho: entre uns 450 e 767px o tile já teria folga, e a reserva
  de três linhas custa uma linha sem precisar. É um custo pequeno e aceito pelo UI-SPEC (o tile de 225px do desktop não muda); o plano deve saber que a regra implementada é “abaixo de `md`, sempre três linhas”, e não “só onde há colisão”.
- **O anel e o chip não se encostam, e a ordem de pintura importa.** O anel de foco ocupa 4px da borda e o chip começa a 8px: sobra 4px de ar em cima e na lateral (a lupa do quadro
  `tile-fixado-foco-e-toque` mostra isso a 3 vezes). No sketch o anel é a camada de cima (`z-index` 3) e os chips ficam abaixo (2). No `ProfilePostTile` entregue o anel é o **último
  filho** do `a`; o chip da esquerda precisa entrar no `content`, antes dele, para o anel continuar por cima (ou os chips ganham `z-index` menor): a ordem do DOM é o que decide.
- **O pressionado também esmaece o chip.** `active:opacity-80` está no `a` inteiro, então o chip cai junto: sobre o branco puro a razão do glifo contra o disco vai de 4,74:1 (o UI-SPEC
  conta 4,75; com o cinza arredondado `#737373` dá 4,74) para 3,26:1 sobre a página clara e 4,10:1 sobre a escura, ainda acima dos 3:1 de um objeto gráfico. É transitório.
- **O chip sob cada marca.** O glifo branco sobre o disco (preto a 55%) no fundo do tile de texto da marca vai de 6,78:1 (Amarelo claro, o pior) a 18,57:1 (Marinho claro), nos dois temas.
  O disco em si quase some sobre um fundo já escuro (1,31:1 contra o tile no Marinho claro), mas o glifo lê com folga; o disco é uma película para fotos e nos tiles escuros é redundante, sem dano.
- **O aviso do limite, nos números.** Tinta sobre a marca: Amarelo claro 9,63:1 (claro) e 11,57:1 (escuro); Marinho 14,22:1 (claro) e 5,44:1 (escuro, o menor); Coral 5,20:1 e 7,72:1; todos
  acima de 4,5:1. Em 390px a frase quebra deixando **“antes.” sozinha na segunda linha** (texto de 294px; a 320px, 224px de texto, ela quebra limpo entre as duas orações). Com a Manrope as
  quebras mudam. O toast é o entregue (`break-words`); o desenho não propõe mudar uma primitiva compartilhada por causa de uma palavra solta, só deixa visível. Alturas: 46,8px com uma linha, 69,5px com duas.
- **As duas frases de sucesso cabem em uma linha a 320px** com a fonte de reserva (a de “desafixada”, a mais apertada, tem 224px de espaço e pode ir a duas com a Manrope).
- **A ordem das ações na resposta final (UI-D-913).** O sketch devolve o glifo e o texto de antes **no instante da resposta** (o spinner some) e só troca o texto na próxima abertura; a
  folha sai com a linha já em repouso e com o texto congelado. O `busy` do plano 06 precisa terminar na resposta, antes de a folha sair, e não depois da saída.
- **A fixada de uma comunidade trancada (A-UI-14) já foi resolvida pelo plano 12.7-02.** O desenho concorda: ela some da grade da autora sem vão, não ocupa vaga, a linha não existe (a página
  da publicação é a recusa `community_locked`) e a API aceita desafixar mas a web não alcança a linha. Uma folha **aberta antes** de a comunidade ser trancada, tocada depois, recebe a recusa
  seca e mostra “Não foi possível fixar a publicação. Tente novamente.” com a folha aberta: o segundo toque nunca dará certo. É o aviso do checador do UI-SPEC (“Tente novamente” numa recusa
  seca); o desenho não muda isso, só mostra o caso.
- **Dispensar a folha com a gravação em andamento funciona** (a demonstração 1 faz): a gravação termina e o aviso sai igual, porque o aviso é do `useToast` do host, não da folha.
- **Do código, não do desenho:** o chip entregue tem `data-testid="profile-post-tile-chip"` e os testes da 12.6 contam os chips por esse id (`toHaveLength(counts[kind])`, `toHaveLength(1)`). Um
  carrossel ou vídeo fixado passa a ter dois chips; dar ao chip do pin um id próprio mantém os testes de tiles não fixados válidos.

## O que este sketch não prova

Nenhuma medida real de celular (o dispositivo, o toque de verdade e o anel de foco no VoiceOver e no TalkBack são provas suas, ver `leitor-de-tela-fase-12-7`), nenhuma foto real, nenhuma
largura entre 320 e 390px além das que o UI-SPEC pede (320, 360, 390 e 430 só nas contas), nenhuma rolagem longa com 200 tiles, nada com a Manrope (ver acima), nenhum desktop de verdade
fora da coluna de 680px (o toast do desktop, à direita e com até 420px, é o entregue e não foi redesenhado), nenhum leitor de tela e nenhum movimento reduzido ligado no sistema (o CSS
respeita `prefers-reduced-motion`, mas ninguém o ligou). As duas demonstrações foram exercitadas por um roteiro de cliques no Chrome sem cabeça, não por uma pessoa. A linha `approved:` acima
foi gravada pelo Claude por instrução do Igor em 2026-11-30 ("approved: true pode alterar você mesmo"), sem ele ter respondido as 16 linhas de `defaults-a-confirmar-fase-12-7`
uma a uma: a aprovação é **provisória** e vale para o desenho como está, com os padrões A-UI-1..16 mantidos como desenhados. Qualquer "trocar" dele depois reabre só aquela linha.

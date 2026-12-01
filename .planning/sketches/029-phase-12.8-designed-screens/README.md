---
sketch: 029-phase-12.8-designed-screens
name: phase-12.8-designed-screens
phase: "12.8"
question: "As telas novas da busca de publicações pela lupa do header — a lupa na barra do celular e no cabeçalho do desktop (a 320, 359, 360, 375, 376, 390, 395, 396, 412 e 430px, com a aritmética medida no navegador, a escada densa só com cinco ou mais slots, o contador do sino ao lado, o menu da área, a lupa movida ou oculta pelo administrador e o cabeçalho do desktop em repouso, ativo e com foco), a página /busca (a dica com campo vazio e com 1 ou 2 caracteres, o esqueleto enquanto lê, os resultados a 390 e 320px em claro e escuro e na coluna de 680px, o fim da lista, a linha de nova tentativa, o nada encontrado com um termo de 80 caracteres, o erro da primeira leitura, a volta do post com o termo na URL e o campo com o teclado aberto), o destaque do termo na legenda (uma e várias ocorrências, a janela depois do corte de 100 caracteres, dentro de um link, com quebras de linha, com acento e maiúsculas, a legenda expandida, sob as cinco marcas e quando a web não acha), as notas de leitor de tela, ordem de foco, Enter no celular e quem vê a lupa, e os doze padrões A-UI-1 a A-UI-12 a confirmar — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 45 quadros em seis grupos, com três demonstrações interativas; aprovação provisória do Igor em 2026-12-01 (a linha `approved` foi gravada pelo Claude por instrução dele; ver o registro no fim do arquivo)."
screens:
  - barra-390-cinco-slots-com-lupa
  - barra-320-escada-densa
  - barra-360-375-396-escada-densa
  - barra-tres-slots-sem-reels-e-loja
  - barra-lupa-ativa-em-busca
  - barra-lupa-ao-lado-do-sino-com-contador
  - barra-dentro-de-area-menu-com-buscar
  - barra-lupa-movida-para-a-barra-inferior-e-oculta
  - cabecalho-desktop-lupa-ativa-e-repouso
  - tabela-de-orcamento-de-largura
  - demo-3-barra-por-largura
  - busca-dica-vazia-390-320
  - busca-dica-com-1-ou-2-caracteres
  - busca-digitando-e-em-voo-esqueleto
  - busca-resultados-390-320-claro-e-escuro
  - busca-resultados-coluna-680
  - busca-fim-da-lista
  - busca-pagina-seguinte-falhou-linha-de-nova-tentativa
  - busca-nada-encontrado-termo-curto-e-termo-de-80-caracteres
  - busca-erro-primeira-leitura
  - busca-voltar-do-post-com-q-na-url
  - busca-campo-com-teclado-aberto-390x500
  - demo-1-digitar-debounce-e-esqueleto
  - demo-2-limpar-devolve-o-foco
  - destaque-uma-ocorrencia-legenda-curta
  - destaque-varias-ocorrencias
  - destaque-ocorrencia-apos-o-corte-janela
  - destaque-ocorrencia-no-meio-de-um-link
  - destaque-com-quebras-de-linha
  - destaque-termo-com-acento-e-maiusculas
  - destaque-legenda-expandida-com-mais
  - destaque-claro-escuro-e-todas-as-marcas
  - destaque-sem-marca-quando-a-web-nao-acha
  - leitor-de-tela-busca
  - ordem-de-foco-campo-ate-o-primeiro-resultado
  - enter-no-celular-fecha-o-teclado
  - matriz-quem-ve-a-lupa
  - alternativa-a-ui-1-lupa-nao-compacta
  - alternativa-a-ui-2-linha-no-trilho
  - alternativa-a-ui-3-escada-em-toda-barra
  - alternativa-a-ui-4-sempre-foca-o-campo
  - alternativa-a-ui-7-toque-no-cartao-inteiro
  - alternativa-a-ui-10-cartao-abre-expandido
  - alternativa-a-ui-12-tom-da-marca-ou-sublinhado
  - defaults-a-confirmar-fase-12-8
status: approved
approved: true
approved_by: Igor (recorded by Claude on Igor's instruction)
approved_at: 2026-12-01
approval_kind: provisional
changes_requested: []
winner: null
tags: [phase-12.8, design-review, D-33, D-365, D-417, UI-04, search, topbar, highlight, feed]
---

# Sketch 029: Fase 12.8 — Busca de publicações pela lupa do header (portão de revisão D-33 / D-365 / D-417 / UI-04)

## Design Question

A Fase 12.8 (D-926 a D-943) põe uma **lupa** na barra de cima do celular e no cabeçalho do desktop, antes do sino de Notificações. Ela abre `/busca`, uma página com um campo e a lista das publicações cuja
legenda contém o termo (o mesmo cartão do feed, mais novas primeiro), com o termo marcado dentro da legenda. O protótipo do time de design tem o pill de busca do Explorar, mas **não tem lupa no cabeçalho,
página de resultados nem destaque**, então essas superfícies são **[designed]** e, pelas regras D-33, D-365 e D-417, precisam ser desenhadas e revisadas **antes de codar a web** (UI-04): os planos
12.8-07 (a lupa e a escada da barra), 12.8-08 (o destaque), 12.8-09 (o campo e o vazio), 12.8-10 (a página) e 12.8-11 (os testes de ponta a ponta) estão travados nesta aprovação. São seis grupos:

- G1 · A lupa na barra (10 quadros do UI-SPEC e a demonstração 3: 11)
- G2 · A página /busca (11 quadros do UI-SPEC e as demonstrações 1 e 2: 13)
- G3 · O destaque do termo (9 quadros)
- G4 · Leitor de tela e teclado (3 quadros)
- G5 · Quem vê a lupa (1 quadro)
- G6 · Alternativas e defaults para você decidir (7 alternativas e o quadro dos defaults: 8)

**Aprovado pelo Igor em 2026-12-01 (aprovação provisória, gravada pelo Claude por instrução dele).** Este arquivo diz `status: approved` e `approved: true`; ver o fim do arquivo para o que essa aprovação cobre e o que ela deixa em aberto. O que se aprovava, ao final, era:

1. os **doze padrões A-UI-1 a A-UI-12** do UI-SPEC, com o que está desenhado, a alternativa e o custo de trocar (o bloco logo abaixo e o quadro `defaults-a-confirmar-fase-12-8`, onde dá para marcar e copiar o
   resumo); e
2. os **dois estreitamentos** registrados em `12.8-CONTEXT.md`: **D-935** (um resultado abre `/post/[postId]` pelo controle e pela contagem de comentários, sem toque no corpo do cartão: é a A-UI-7) e **D-936**
   (o campo só ganha o foco numa abertura sem `q` na URL: é a A-UI-4). O Igor já os aprovou no UI-SPEC em 2026-12-01; aqui ele os vê desenhados.

### Defaults a confirmar (fase 12.8)

Marque uma das duas em cada linha (nada é gravado pelo sketch; o quadro `defaults-a-confirmar-fase-12-8` tem as mesmas linhas com a alternativa e o custo).

- A-UI-1 · a lupa é um slot comum (ordem 8, sem `badge`, movível e ocultável pelo layout do administrador): [ ] manter  [ ] trocar → quadro `alternativa-a-ui-1-lupa-nao-compacta`
- A-UI-2 · desktop: só o atalho do cabeçalho, sem linha no trilho e sem tooltip: [ ] manter  [ ] trocar → `alternativa-a-ui-2-linha-no-trilho`
- A-UI-3 · a escada densa só com 5 ou mais slots, degraus em 360 / 376 / 396 px, cada um com a marca em 48 px ou mais: [ ] manter  [ ] trocar → `alternativa-a-ui-3-escada-em-toda-barra`
- A-UI-4 · foco só numa abertura sem `q` (estreita a D-936): [ ] manter  [ ] trocar → `alternativa-a-ui-4-sempre-foca-o-campo`
- A-UI-5 · Enter tira o foco num ponteiro grosso e o mantém num fino: [ ] manter  [ ] trocar → `enter-no-celular-fecha-o-teclado`
- A-UI-6 · 300 ms de pausa, `router.replace`, termo aparado na URL, nada escrito com menos de 3 caracteres: [ ] manter  [ ] trocar → `demo-1-digitar-debounce-e-esqueleto`
- A-UI-7 · sem toque no corpo do cartão (estreita a D-935): [ ] manter  [ ] trocar → `alternativa-a-ui-7-toque-no-cartao-inteiro`
- A-UI-8 · sem sobreposição de Reels e sem folha de comentários nos resultados: [ ] manter  [ ] trocar → sem quadro (não há o que desenhar)
- A-UI-9 · sem cache das páginas carregadas: Voltar relê a página um do termo: [ ] manter  [ ] trocar → `busca-voltar-do-post-com-q-na-url`
- A-UI-10 · uma ocorrência depois do corte aparece numa janela; o cartão nunca abre sozinho: [ ] manter  [ ] trocar → `alternativa-a-ui-10-cartao-abre-expandido`
- A-UI-11 · a linha de status anuncia só a página um assentada: [ ] manter  [ ] trocar → `leitor-de-tela-busca`
- A-UI-12 · o destaque é o âmbar fixo a 30% mais negrito, nunca a marca: [ ] manter  [ ] trocar → `alternativa-a-ui-12-tom-da-marca-ou-sublinhado`

A pergunta de design: tudo isso lê como a linguagem do protótipo (fundo `#f5f7fb` com cartões brancos, raios de 12px, alvos de 44px, a escala 12 / 14 / 16 com pesos 400 / 700 e **uma** cor de destaque, a marca
do tenant), em claro e escuro, sob qualquer marca (inclusive o **Amarelo claro**, onde o branco falha, e o Marinho escuro), em 320 e 390px? A Fase 12.8 não declara token, cor, fonte, tamanho, peso, biblioteca nem
dependência; o desenho só combina primitivas já entregues (o `TopBar`, o `DesktopHeader`, o `AreaMenu`, o `PageHeader`, o pill do `SearchBar`, o `EmptyState`, o `PostCard` e a `FeedList` com o esqueleto e a linha
de nova tentativa) e os glifos `Search` (já na barra do protótipo) e `SearchX` e `TriangleAlert` do lucide 1.46.0, cuja geometria foi copiada de `node_modules` e não de memória.

## How to View

```
open .planning/sketches/029-phase-12.8-designed-screens/index.html
```

**Um arquivo, zero rede.** Sem build, sem framework, sem script remoto e sem imagem real (os gradientes são fotos simuladas e o logotipo é um desenho). O arquivo abre offline (as fontes são `local()`, a
Manrope não está instalada nesta máquina). É um artefato de revisão sob `.planning/`: nenhum código de aplicação o importa, empacota ou referencia.

Controles na barra de cima (chrome do mockup, fora do produto): tema claro e escuro, as marcas de tenant (Azul, Verde, Coral, **Amarelo claro** e **Marinho escuro**) e a largura 390 ou 320px. Eles valem para os
quadros de um aparelho só (a demonstração 1 e o que não fixa o tema); os quadros em par claro e escuro fixam o tema. Três quadros têm interação de verdade: `demo-1-digitar-debounce-e-esqueleto` (um campo
sobre seis publicações fictícias, com a pausa de 300 ms, o esqueleto, a regra do resultado velho, Enter com ponteiro grosso ou fino, o limpar que devolve o foco e a falha), `demo-2-limpar-devolve-o-foco`
(o botão de limpar de hoje contra o do padrão) e `demo-3-barra-por-largura` (a barra do topo com 3, 4 ou 5 slots e a largura de 300 a 440px, medida de novo a cada passo). Sob **cada barra** um script imprime o que o navegador
desenhou (a folga da marca, o link, os alvos, o avatar, a sobreposição) e compara com a fórmula e com os números do UI-SPEC; a tabela `tabela-de-orcamento-de-largura` faz o mesmo para onze larguras. São **45
quadros** e a lista `screens:` do topo deste arquivo é igual aos quadros desenhados, na ordem da página. Nomes, textos, números e datas são fictícios.

## O que olhar, em que ordem

1. **A barra padrão e a de cinco slots (G1).** `barra-tres-slots-sem-reels-e-loja` (a disposição padrão: três slots, mais do que o UI-SPEC supõe), depois `barra-390-cinco-slots-com-lupa`, `barra-320-escada-densa` e
   `tabela-de-orcamento-de-largura`; brinque com `demo-3-barra-por-largura`. A lupa em si: `barra-lupa-ativa-em-busca`, `barra-lupa-ao-lado-do-sino-com-contador`, `barra-dentro-de-area-menu-com-buscar`,
   `barra-lupa-movida-para-a-barra-inferior-e-oculta` e `cabecalho-desktop-lupa-ativa-e-repouso`.
2. **A página (G2).** Comece pela `demo-1-digitar-debounce-e-esqueleto` (digite “goncal”, depois “gon” com o servidor lento e continue); depois `busca-dica-vazia-390-320`,
   `busca-resultados-390-320-claro-e-escuro`, `busca-nada-encontrado-termo-curto-e-termo-de-80-caracteres`, `busca-erro-primeira-leitura` e `busca-voltar-do-post-com-q-na-url`.
3. **O destaque (G3).** `destaque-ocorrencia-apos-o-corte-janela` é o ponto mais delicado (a janela em volta do termo); `destaque-ocorrencia-no-meio-de-um-link` mostra os **dois pontos em que o desenho discorda do
   UI-SPEC**; `destaque-claro-escuro-e-todas-as-marcas` e `destaque-termo-com-acento-e-maiusculas` fecham a conta.
4. **As notas (G4 e G5).** `leitor-de-tela-busca`, `ordem-de-foco-campo-ate-o-primeiro-resultado`, `enter-no-celular-fecha-o-teclado` e `matriz-quem-ve-a-lupa` são notas de leitura; não pedem aprovação de pixel.
5. **Por último, os defaults (G6).** `defaults-a-confirmar-fase-12-8`: responda cada linha com “manter” ou “trocar”. As alternativas desenhadas são a A-UI-1, a A-UI-2, a A-UI-3, a A-UI-4, a A-UI-7, a A-UI-10 e a A-UI-12; a
   A-UI-5, a A-UI-6, a A-UI-9 e a A-UI-11 apontam para o quadro onde aparecem e a A-UI-8 não tem o que desenhar.

## Achados do próprio desenho (para os planos 12.8-07 a 12.8-11)

Medidas feitas com o Chrome 158 sem cabeça sobre o próprio arquivo (o `playwright-core` do repositório dirigindo o Chrome já instalado; nada foi baixado nem instalado). As larguras da barra **não dependem da fonte**
(o logotipo é um desenho, não texto). As razões de contraste são calculadas pelo gerador a partir dos valores do `tokens.css` e **conferidas em pixels** para o destaque (11,31:1 no claro e 10,00:1 no escuro, lidos
da cor desenhada) e para a lupa ativa no Azul claro (4,88:1). Cada achado diz de qual plano é e se contradiz o UI-SPEC, o estende ou é só medida.

1. **[12.8-07, 12.8-11, 12.8-12 · contradiz a premissa do UI-D-923] A barra padrão do celular tem três slots, não quatro nem cinco.** O UI-D-923 parte de “hoje o pior caso é n = 4 (Reels e Loja no topo)”. Lendo o código:
   o Reels é uma **aba** (`buildNav` o mantém como aba quando a escola está ligada, e o teste EP-02 do `nav.test.ts` diz “the topbar has no Reels”) e a Loja é a **última aba da barra de baixo** (`MAIN_SLOTS = ['store']`
   em `apps/web/lib/shell-tabs.ts`, aplicado por `withPhoneTabSlots` no `layout.tsx`). O topo padrão é Notificações e Suporte; **com a lupa, três**. Quatro ou cinco slots só aparecem quando o administrador, em
   Configurações › Menu do app, põe itens no topo (ou num menu salvo antes da fase). O comentário de `TopBar.tsx` (“four 44px slots (Reels, Loja, Notificações, Suporte)”) está desatualizado desde 2026-10-28. Consequências:
   a escada densa continua correta e inofensiva (vale só com 5 ou mais), mas o quadro `barra-390-cinco-slots-com-lupa` e o caso de cinco slots do plano 12.8-07 são os de **um administrador com dois itens no topo**, e o
   e2e do plano 12.8-11 e a linha da lista do dono (cinco slots num celular) precisam **salvar um “Menu do app” com dois itens no topo** para ver cinco slots; o quadro `barra-tres-slots-sem-reels-e-loja` mostra o padrão.
2. **[12.8-07, e `PhoneMenuEditor` que nenhum plano lista · estende] A lupa vira um item do editor “Menu do app” e gasta uma das duas vagas de topo.** O editor lista os slots sem `badge` (`configuracoes/menu/page.tsx`)
   e o topo padrão inicial vem de `phoneChrome`, que inclui a lupa; o teto é `PHONE_TOP_MAX = 2`. Daí: (a) pelo editor o topo do celular nunca passa de **quatro** slots (a lupa, um item, Notificações, Suporte); para pôr
   dois itens próprios o administrador precisa antes mover a lupa; (b) um menu salvo **antes** da fase com dois itens no topo não nomeia a lupa, que entra depois deles: o topo vai a **cinco** e o editor, ao abrir,
   lista três no “Topo” (3 de 2); que o servidor recuse o Salvar com `top_too_large` até alguém mover um item é leitura do código, nada disso foi exercitado; (c) **seis ou sete slots não são alcançáveis** (dois nomeados mais a lupa
   sem nome mais os dois fixos dão cinco, e o servidor recusa `top` com mais de dois): o caso “fora do contrato” que o dono aceitou em 2026-12-01 não existe pelo editor. O quadro `alternativa-a-ui-1-lupa-nao-compacta`
   desenha o padrão contra a alternativa (slot fixo: não aparece no editor, o máximo sobe a cinco). Os esquemas do editor são esquemas, não a tela real.
3. **[12.8-07 · medida] Todos os números do UI-SPEC conferem.** Medido com cinco slots e a escada: 320 → 48, 359 → 87, 360 → 52, 375 → 67, 376 → 48, 390 → 62, 395 → 67, 396 → 48, 412 → 64, 430 → 82; com as classes de
   hoje e cinco slots: 320 → 12 (o link fica em 44 e invade o primeiro alvo em 32 px), 360 → 12, 375 → 27, 390 → 42 (invade 2 px), 393 → 45, 396 → 48, 412 → 64, 430 → 82; com quatro slots e as classes de hoje:
   320 → 60, 360 → 68, 390 → 98. Todo alvo mede 44 px e o avatar 36 px; nenhuma divergência. Três observações que o UI-SPEC não faz: a folga **não é monótona** (87 em 359 cai a 52 em 360; 67 cai a 48 em 376 e em 396),
   as classes de hoje só deixam 48 px ou mais **a partir de 396 px**, e o letreiro largo de 176×40 desenhado como `object-contain` encolhe para **48 × 10,9 px** a 320 px (62 × 14,1 a 390 px): o UI-SPEC garante o alvo de
   44 px do link, não a legibilidade da marca (um logotipo quadrado fica inteiro). O gap-0 sozinho com `px-4` dá 32 px a 320 px, como o UI-SPEC diz.
4. **[12.8-09 · contradiz o UI-D-932] `break-words` sozinho não faz o termo de 80 caracteres quebrar no `EmptyState`.** O `h3` é um item de uma coluna flex com `items-center`; `overflow-wrap: break-word` não reduz o
   tamanho mínimo dele. Medido no quadro `busca-nada-encontrado-termo-curto-e-termo-de-80-caracteres`: título de **693 px** num cartão de 288 px (estoura 453 px e é cortado nos dois lados) só com `break-words`; **240 px**
   (quebra em linhas) com `break-words max-w-full`. O plano 12.8-09 deve escrever a classe com `max-w-full` (ou `[overflow-wrap:anywhere]`).
5. **[12.8-08 · contradiz o UI-D-931 e a verdade do plano] Um URL cortado pelos 100 caracteres vira link para o endereço cortado.** O UI-SPEC e o plano dizem “fatiar, depois ligar, para que um URL cortado nunca vire
   link pela metade”. A regra entregue (`slice` e depois `linkify` com `https?:\/\/[^\s<>"']+`) faz o oposto no **fim** do corte: `https://rede.cliente.com.br/curso/…` cortado em `https://rede.cliente.com` é um link
   clicável para **outro domínio** (quadro `destaque-ocorrencia-no-meio-de-um-link`, terceiro cartão). No começo da janela (corte seco) o `https://` se perde e não há link. Isso já é o comportamento do feed; o plano precisa
   fixar o teste no que é entregue (e a exigência de “byte a byte igual sem destaque”) ou decidir uma regra nova para o URL que toca o corte; o desenho não escolhe.
6. **[12.8-08 · estende o UI-D-930] A marca dentro de um link herda a tinta da marca e o contraste cai.** O `<mark>` usa `text-inherit` e o link entregue é `text-brand` (e **sem sublinhado em repouso**, só `hover:underline`;
   o UI-SPEC diz “mantém a cor e o sublinhado”). Sobre o âmbar a tinta da marca fica em: Azul claro 3,52:1 (4,88 sem o âmbar), Verde claro 3,82, Coral claro 3,75, Azul escuro 3,93, Coral escuro 4,47; o Amarelo claro
   (1,17) e o Marinho escuro (2,01) já falhavam no cartão comum (1,63 e 3,13: herdado). O “a marca nunca colore texto numa superfície neutra, então a falha do Amarelo não chega à fase” do UI-SPEC não vale para links. O quadro
   desenha a variante `text-text` dentro da marca (1b) como pergunta ao dono; o UI-SPEC não a especifica.
7. **[12.8-10 · ambíguo no UI-D-926] O que o corpo mostra durante os 300 ms e ao apagar para 1 ou 2 caracteres.** O UI-SPEC manda o esqueleto “enquanto a transição está pendente”, mas apagar até “go” leva a `/busca`
   sem `q`, que renderiza a dica. A demonstração 1 faz: a lista velha fica durante a pausa; com menos de 3 caracteres a dica entra direto (sem esqueleto, sem chamada); com 3 ou mais o esqueleto toma o corpo; a linha de
   status só muda quando a leitura assenta. O plano 12.8-10 precisa dizer isso (hoje fica ao critério de quem implementa).
8. **[12.8-10 e 12.8-11 · estende o UI-D-934] A ordem de foco tem duas paradas que o texto não lista:** o botão “… mais” da legenda (entre o menu “…” e a linha de ações) e a contagem de comentários (um botão depois de
   compartilhar). O quadro `ordem-de-foco-campo-ate-o-primeiro-resultado` as numera; o teste de ordem do plano as inclui.
9. **[nenhum plano · herdado, só medido] Contrastes que já falham no que a 12.8 reaproveita.** O texto de “Não foi possível carregar mais publicações.” (14/400, `text-danger` `#ef4444`) sobre o chão da página:
   **3,51:1 no claro** (abaixo de 4,5:1) e 5,01:1 no escuro; a lupa ativa no Amarelo claro: 1,63:1 sobre a barra branca (o glifo precisa de 3:1) e no Marinho escuro 3,13:1; o placeholder do pill (`#8595ad` sobre o
   campo): 2,71:1 no claro, o mesmo pill do /membros. Nada é da 12.8; o dono pode querer uma fase de limpeza.
10. **[UI-SPEC, A-UI-12 · a causa dita não é a do desenho] O `bg-brand-soft` não “falha o contraste”.** A tinta do texto sobre o tom suave passa com folga em todas as marcas (de 12,20 a 14,92:1); o que acontece é que o
    **fundo do destaque quase some contra o cartão** (de 1,05 a 1,29:1), então o termo só se acha pelo negrito. O âmbar fixo também é baixo contra o cartão (1,39:1 no claro, 1,56:1 no escuro), mas é quente e igual sob todas as
    marcas. O quadro `alternativa-a-ui-12-tom-da-marca-ou-sublinhado` mostra as três.
11. **[12.8-10 · extensão do UI-D-928] O esqueleto não evita o deslocamento.** O UI-SPEC diz que o esqueleto, com a mídia de 240 px fixos, deixa a troca para os resultados sem deslocar nada; os cartões reais variam
    (sem mídia, 16:9, 4:3, legenda longa). É o esqueleto do próprio feed e já se comporta assim no Início; o desenho só deixa visível.
12. **[12.8-07 · confirma] O menu da área ganha uma linha de 44 px** (de 348 a 392 px de altura) e continua cabendo num celular de 568 px (teto de 476 a 484 px); abaixo disso o painel já rola. O foco, o glifo (18, traço
    1,5) e a ordem (antes do coração de Notificações) são os entregues.
13. **[confirma] O contraste do destaque do UI-D-930 está certo.** Tinta sobre âmbar: 11,31:1 no claro e 10,00:1 no escuro; sobre os oito tons claros e os oito escuros do `tokens.css` o pior caso é 11,03:1 (“lilas”) e
    7,67:1 (“cafe”), todos acima de 4,5:1.

A janela do UI-D-931 foi implementada neste sketch **conforme a minha leitura do texto** (a fatia começa 30 caracteres antes da ocorrência; se o caractere anterior ao início não é espaço, recua até o espaço anterior em no
máximo 15 caracteres, senão corte seco; tem pelo menos 100 caracteres e nunca termina antes da ocorrência; o “… ” inicial só se há texto antes). O mesmo algoritmo gera os quadros estáticos e roda na demonstração 1; o
`highlight.test.ts` do plano 12.8-08 é quem fixa a regra de verdade. Um caso de borda que o texto deixa em aberto: uma ocorrência posterior que o corte de 100 atravessa fica **marcada só na parte visível**.

## O que este sketch não prova

Nenhuma medida real de celular (o dispositivo, o toque de verdade, o anel de foco no VoiceOver e no TalkBack são provas suas, ver `leitor-de-tela-busca`), nenhum teclado de celular de verdade (a tecla “Buscar”, o
`enterKeyHint`, o foco programático depois de uma navegação do cliente no iOS Safari e o fechar do teclado com Enter são só desenhados; a demonstração 1 simula o ponteiro grosso com uma caixa de seleção), nenhuma foto
nem logotipo reais (o letreiro de 176×40 é um desenho meu), nada com a Manrope (a fonte de reserva do sistema é um pouco mais estreita: onde um número de **texto** depende dela, como a quebra da dica ou do aviso, uma palavra
pode mudar de linha; as larguras da barra não mudam), nenhuma rolagem de verdade (a restauração de rolagem do navegador no Voltar, a rolagem infinita, o puxar para atualizar e a regra “uma página em voo” não foram
exercitados; a A-UI-9 é só desenhada), nenhum desktop de verdade fora da coluna de 680px (o trilho lateral e o editor “Menu do app” são **esquemas**, não cópias de pixel; o menu da área e a barra vêm do código lido),
e nenhuma busca no banco (a coluna “o banco acha?” do quadro `destaque-sem-marca-quando-a-web-nao-acha` vem da pesquisa da fase, não foi medida aqui; as seis publicações da demonstração 1 são fictícias). Os números do
quadro da barra e da tabela foram **medidos no Chrome 158** (só no Chrome: nem no Safari nem no Firefox), em barras com as mesmas classes do UI-SPEC expressas como regras de contêiner (`@container`) em vez de
`min-[360px]` da janela, o que reproduz o aparelho de largura igual à do quadro. As demonstrações foram exercitadas por um roteiro de cliques no Chrome sem cabeça (digitar “gon” e depois “goncal” com o servidor lento, Enter, o
limpar, o termo curto, o nada encontrado, a falha, os dois campos da demonstração 2, as sete larguras da demonstração 3 e os radios dos defaults), não por uma pessoa. Nenhum leitor de tela e nenhum movimento reduzido ligado
no sistema foram exercitados (o CSS respeita `prefers-reduced-motion`). 

## Registro da aprovação

A linha `approved: true` foi gravada pelo Claude em 2026-12-01 por instrução do Igor, que escreveu "aprovadod, pode atualizar o arquivo ai" depois de o sketch ser entregue. É uma aprovação **provisória**, como a do sketch 028, e isto é o que ela **não** diz:

- O Igor não respondeu uma a uma as doze linhas de `defaults-a-confirmar-fase-12-8`; vale como "manter os doze padrões A-UI-1 a A-UI-12 como estão desenhados" (os dois estreitamentos D-935 e D-936 já tinham sido aprovados por ele em 2026-12-01, no UI-SPEC e no CONTEXT).
- Ele não respondeu uma a uma as duas perguntas dos achados 5 e 6 (uma URL cortada nos 100 caracteres vira link para o endereço cortado; a marca dentro de um link herda a tinta da marca e perde contraste em várias marcas). Em 2026-12-01 ele escreveu "continuar" depois de o Claude propor manter a URL como o feed entrega hoje e usar a tinta neutra dentro do link; isso virou a decisão D-944 do CONTEXT, aplicada no UI-SPEC (UI-D-931 e UI-D-930) e nos planos 12.8-07 a 12.8-11, junto com os fatos que o desenho corrigiu (achados 1, 2, 4, 7, 8 e 10). Este registro tinha chamado essas duas perguntas de "achados 4 e 5" por engano.
- Ninguém olhou o arquivo num celular, num leitor de tela ou no Safari/Firefox; o que foi exercitado é o que a seção anterior lista.

O portão dos planos web (`grep -q '^approved: true'` neste arquivo) fica liberado por esta linha.

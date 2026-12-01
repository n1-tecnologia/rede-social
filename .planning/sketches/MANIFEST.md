# Sketch Manifest

## Design Direction

The design authority is the design team's prototype (`reference/frontend-design/`, git `05f68b1`):
Manrope, a light `#f5f7fb` ground with white cards, navy text, 12px radii, 44px touch targets, a
floating glass BottomNav, and a single accent colour that is the tenant's brand (D-25). Screens the
prototype does not cover are designed in that same language from the primitives ported into
`@rede-social/ui` and reviewed with the design team before implementation (UI-04, D-33).

## Reference Points

- `reference/frontend-design/` — the prototype (member shell, auth pages, primitives)
- `.planning/phases/02-tenant-shell-branding-platform-panel/02-UI-SPEC.md` — the UI contract every
  [designed] screen is drawn from (Component Inventory, Copywriting Contract, Visual Anchors)
- `.planning/phases/04-feed/04-UI-SPEC.md` — the Phase 4 contract the [designed] feed surfaces are
  drawn from (Composer / Link preview / Attachment contracts, Copywriting Contract, Visual Anchors)
- `.planning/phases/05-communities-stories/05-UI-SPEC.md` — the Phase 5 contract the [designed]
  stories and community surfaces are drawn from (Stories strip / Story viewer / Story publish &
  history / Community surface contracts, Copywriting Contract incl. the UI-D-46 vocabulary
  amendment, Visual Anchors)
- `.planning/phases/05.2-story-highlights/05.2-UI-SPEC.md` — the Phase 05.2 contract the [designed]
  highlight surfaces are drawn from (UI-D-59..UI-D-80, Component Inventory, Copywriting Contract,
  Screen contracts, Visual Anchors, UI Considerations)
- `.planning/phases/05.3-reels/05.3-UI-SPEC.md` — the Phase 05.3 contract the [designed] Reels
  surfaces are drawn from (UI-D-81..UI-D-99, Component Inventory, Copywriting Contract, Screen
  contracts, Visual Anchors, UI Considerations), with the design team's print
  `.planning/phases/05.3-reels/reels-design.png`
- `.planning/phases/06-events/06-UI-SPEC.md` — the Phase 6 contract the [designed] Events surfaces
  and the three [proto] deltas are drawn from (UI-D-200..UI-D-217, Component Inventory, Copywriting
  Contract, Action zone contract, Screen contracts, Visual Anchors, UI Considerations)
- `.planning/phases/07-notifications-web-push-chat/07-UI-SPEC.md` — the Phase 7 contract the
  [designed] notification, push and support surfaces and the two [proto] deltas are drawn from
  (UI-D-250..UI-D-268, Component Inventory, Copywriting Contract, Screen contracts, Visual Anchors,
  UI Considerations)
- `.planning/phases/08.2-loja-e-acesso-a-comunidades-por-compra/08.2-UI-SPEC.md` — the Phase 08.2
  contract the [designed] store surfaces are drawn from (UI-D-366..UI-D-388, Component Inventory,
  Copywriting Contract, Screen contracts, Visual Anchors, UI Considerations)
- `.planning/phases/08.3-cursos-admin-de-curso-modulo-aula-trilha-e-live/08.3-UI-SPEC.md` — the
  Phase 08.3 contract the [designed] school admin surfaces are drawn from (UI-D-389..UI-D-412,
  Component Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI
  Considerations)
- `.planning/phases/08.5-liberacao-de-cursos-e-lives-para-o-membro/08.5-UI-SPEC.md` — the Phase
  08.5 contract the [designed] member school surfaces and the [proto] porting deltas are drawn from
  (UI-D-423..UI-D-445, Component Inventory, Copywriting Contract, Screen contracts, Visual Anchors,
  Sketch gate, UI Considerations)
- `.planning/phases/08.6-area-de-membros/08.6-UI-SPEC.md` — the Phase 08.6 contract the [designed]
  member area surfaces (bell rows and push, empty school and hidden sections, live-now row, locked
  next live, reminder toggle, admin preview, several tracks, Progresso, "Reativar live", loading and
  error states, the area-row comparison) and the [proto] porting deltas are drawn from
  (UI-D-446..UI-D-465, Component Inventory, Copywriting Contract, Screen contracts, Visual Anchors,
  Sketch gate, UI Considerations)
- `.planning/phases/09-rede-social-follow-member-posts-and-explorar/09-UI-SPEC.md` — the Phase 09
  contract the [designed] Rede social surfaces (the Início · Explorar row with "Encontrar pessoas",
  Explorar and its three empty states, "Siga para ver", the profile counts block, the private lists
  and the member directory row, the member composer, the platform `social` row with its
  confirmation and limits sheet, the comment notice, the moderation log sentence) and the [proto]
  `FollowButton` / counts / `UserListItem` porting deltas are drawn from (UI-D-491..UI-D-512,
  Component Inventory, Copywriting Contract, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/09.1-acesso-por-gateway-de-pagamento/09.1-UI-SPEC.md` — the Phase 09.1
  contract the [designed] payments surfaces (the Configurações "Pagamentos" row; the Pagamentos
  frame with the Configuração · Acessos · Eventos tabs; the Integração card, the access products and
  the "Exigir assinatura para entrar" switch with its release-checkbox confirmation; the Acessos list
  and sheets; the Eventos list; the "Sua assinatura não está ativa" screen; the no-access notice on
  sign-up, login and join; the Membros pill, chip and sheet note; the product form "Pagamento" block;
  the gateway-mode product page; the "Compra confirmada" bell row and push; the platform `payments`
  row) are drawn from (UI-D-513..UI-D-532, Component Inventory, Copywriting Contract, Screen
  contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/09.2-banco-por-tenant-projeto-supabase-dedicado-por-tenant/09.2-UI-SPEC.md` — the
  Phase 09.2 contract the [designed] database-per-tenant surfaces (the "Novo tenant" Dados "Projeto
  Supabase" group and manual access block, the Resumo "Projeto" row and the "Preparar o banco de dados"
  dialog task; the tenant Banco tab with its overview, Preparação and Credenciais; the tenant list Banco
  column and "Banco com problema" chip; the "Banco: {estado}" header pill and the Status tab guard; the
  member "Comunidade em atualização" and "Comunidade em preparação" screens and the sign-up duplicate
  e-mail line) are drawn from (UI-D-533..UI-D-548, Component Inventory, Copywriting Contract, Screen
  contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/09.4-projeto-do-tenant-no-supabase-do-cliente/09.4-UI-SPEC.md` — the Phase 09.4
  contract the [designed] customer-project surfaces (the "Novo tenant" Dados owner choice, token and
  expiry fields and "Como criar o token"; the Resumo owner and token lines; the tenant Banco tab Dono
  and Organização rows and the "Token de acesso" card with its seven states; the "Substituir token"
  sheet; the "Token: {estado}" header and list pills) are drawn from (UI-D-549..UI-D-563, Component
  Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/12-formulario-de-perfil-do-tenant/12-UI-SPEC.md` — the Phase 12 contract the
  [designed] profile form surfaces (the "Formulário de perfil" settings row and builder with its
  Perguntas and Arquivadas tabs, summary, reorder and export; the question editor sheet with the 13
  types, options, limits and locked states; the impact, archive, delete and export dialogs; the
  member completion screen with its 13 controls; the "Há perguntas novas" notice, "Minhas respostas",
  the public answers block and the staff view; the platform module row) are drawn from (UI-D-564..UI-D-599,
  Component Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI
  Considerations)
- `.planning/phases/13-app-nativo-ios-e-android-por-tenant-white-label/13-UI-SPEC.md` — the Phase 13
  contract the [designed] native app surfaces (the splash and launch sequence; the load-failure, update
  and lock screens and the privacy cover; the notification explainer and the notification and "Bloqueio do
  app" rows; the purchase-off padlock; the "Excluir minha conta" row, page, dialog and "Exclusão agendada"
  screen; the platform "App" tab with its six cards) are drawn from (UI-D-600..UI-D-631, Component
  Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/13-app-nativo-ios-e-android-por-tenant-white-label/13-UI-SPEC-ADDENDUM.md` — the
  Phase 13 addendum for D-616..D-619 (the report and block surfaces, the native saved feed, the purchase
  switches starting off, assumptions AD-1..AD-8) the same sketch is drawn from (UI-D-632..UI-D-641)
- `.planning/phases/12.1-perguntas-condicionais-e-etapas-no-formulario-de-perfil/12.1-UI-SPEC.md` — the Phase 12.1
  contract the [designed] steps and conditional-question surfaces (the builder with step cards, the step
  sheet, the condition editor and the Etapa field in the question sheet, the conditional and "Abre N
  perguntas" list markers, the refusal lists, the preview following steps and conditions, the member stepper,
  the warning before answers are deleted, the return stepper, the one-scroll edit with step titles, "Minhas
  respostas" without hidden rows and the staff "Não se aplica") are drawn from (UI-D-642..UI-D-664, Component
  Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/12.2-ramos-condicionais-no-formulario-de-perfil-varias-perguntas/12.2-UI-SPEC.md` — the Phase 12.2
  contract the [designed] conditional-branch surfaces (the builder list with indented branch blocks, the question
  sheet with the Ramo field and "Ramos desta pergunta", the branch sheet, "Desfazer ramo" and "Arquivar ramo", the
  refusal lists grouped by branch, the Arquivadas tab with branches, the Lista | Fluxo selector and the Fluxo tree,
  the preview following branches, the member's shared-rail block, the erase dialog over a tree and the staff "Não se
  aplica") are drawn from (UI-D-665..UI-D-684, Component Inventory, Copywriting Contract, Screen contracts, Visual
  Anchors, Sketch gate, UI Considerations)
- `.planning/phases/10-rede-social-member-stories-and-communities/10-UI-SPEC.md` — the Phase 10
  contract the [designed] member stories and communities surfaces (the Explorar story row with the own
  circle and its "+" badge, the viewer menus and delete dialogs, the member publish screen with the
  destination row and visibility notice, the highlight checklist, the create-community entry with its
  limit notice, "Criada por" on the card and header, the owner-only control matrix, the owner and
  moderator confirmations with the three moderation-log rows, the platform "Comunidades por membro"
  field, and the module-off and blocked-creator states) are drawn from (UI-D-697..UI-D-720, Component
  Inventory, Copywriting Contract, Screen contracts, Visual Anchors, Sketch gate, UI Considerations)
- `.planning/phases/10.1-rede-social-ingresso-pago-do-evento-pela-kiwify/10.1-UI-SPEC.md` — the Phase 10.1
  contract the [designed] paid event ticket surfaces (the event form Ingresso section and its locked, module-off
  and not-connected states; the Pago tag and price on the poster card and hero; the detail action zone with
  "Comprar ingresso", "Esgotado", "Vendas encerradas" and "Venda indisponível"; "Presença confirmada" and the live
  swap; the closed doors of Entrar and check-in; the Participantes origin marks, the "Liberar presença" sheet and
  the over-limit notice; the Pagamentos ticket rows and manual-release dialog; the bell row and push) are drawn
  from (UI-D-740..UI-D-766, Component Inventory, Copywriting Contract, Server view-model, Sketch gate, UI
  Considerations)
- `.planning/phases/10.2-abertura-das-inscricoes-do-evento-com-contagem-regressiva/10.2-UI-SPEC.md` — the Phase 10.2
  contract the [designed] event-opening surfaces (the `Em breve` tag and short countdown on the poster card and hero;
  the detail zone with three count blocks, the exact opening and the swap to "Comprar ingresso" by itself; the
  countdown unit variants; the presence holder's countdown to the event; the form "Abertura das inscrições" field
  and its locked, past-date and error states; the "Antes da abertura" marks in Participantes and Eventos recentes;
  the screen-reader note) are drawn from (UI-D-780..UI-D-796, Component Inventory, Copywriting Contract, Server
  view-model, Sketch gate, UI Considerations)
- `.planning/phases/11-rede-social-direct-messages-member-blocking-and-reports/11-UI-SPEC.md` — the Phase 11
  contract the [designed] direct-message, block and report surfaces (the Conversas list and the top-bar bubble count;
  the direct conversation with its gutter menu trigger and the open, closed, blocker and removed composer strips;
  "Enviar mensagem" on the profile and the `/membros` row; the report and block menus and sheets for the five
  subjects; the admin queue rows and resolve sheets for story, story comment, community and message; the "Começou a te
  seguir" and "Nova denúncia" bell rows and the pushes) are drawn from (UI-D-860..UI-D-881, Component Inventory,
  Copywriting Contract, Server view-model, Sketch gate, UI Considerations)
- `.planning/phases/11.1-permissoes-do-comprador-por-produto-numa-comunidade/11.1-UI-SPEC.md` — the Phase 11.1
  contract the [designed] buyer-permission surfaces (the five permission checkboxes under each community of a
  product with their helper lines; the "Aberto a compradores" switch in the highlight edit sheet and the
  "Compradores" mark in the manage list; the post action row, comment sheet, compose entries, story "+" circle and
  Reels rail where a control is absent instead of disabled; the buyer's story destinations and checklist limited to
  open highlights; the buyer's post composer pinned to the community; the neutral refusal; the state matrix and the
  screen-reader note) are drawn from (UI-D-882..UI-D-898, Component Inventory, Copywriting Contract, Server
  view-model, Sketch gate, UI Considerations)
- `.planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-UI-SPEC.md` — the Phase 12.6
  contract the [designed] profile post grid surfaces (the 3-per-row grid with its skeleton, paging row
  and retry lines; the photo, carousel, video, brand-colour text, link, attachment and author-only
  "Processando" / "Falha no vídeo" tiles with their corner glyph and two-tone focus ring; the "Siga
  para ver as publicações" lock block; the "Publicações" count cell, lone for the admin and locked
  behind the lock; the owner and visitor empty states; the profile page order) are drawn from
  (UI-D-899..UI-D-910, Component Inventory, Copywriting Contract, Server view-model, Defaults chosen
  A-UI-1..A-UI-18, Sketch gate, UI Considerations), with the design team's print
  `.planning/phases/12.6-grade-de-publicacoes-no-perfil/reference-instagram-profile.png`
- `packages/ui/src/styles/tokens.css` — the real token file (two-layer neutrals + tenant brand,
  plus the Phase 4 `--color-like`)

## Sketches

| # | Name | Design Question | Winner | Tags |
|---|------|----------------|--------|------|
| 001 | [phase-02-designed-screens](001-phase-02-designed-screens/README.md) | Do the prototype-less Phase 2 screens (desktop shell, settings, platform panel, accept-invite, suspended/offline, install hint) read as the prototype's own language in light/dark under any tenant brand? | approved (provisional) by the product owner, 2026-09-16 — designer review is a follow-up (D-33) | phase-02, design-review, platform-panel, desktop-shell |
| 002 | [phase-04-designed-screens](002-phase-04-designed-screens/README.md) | Do the six prototype-less Phase 4 surfaces (composer, edit screen, FAB + desktop compose CTA, link-preview card, attachment row, post "…" menu) read as the prototype's own language in light/dark under any tenant brand? | approved (provisional) by the product owner, 2026-09-23 — designer review is a follow-up (D-33) | phase-04, design-review, D-33, UI-04, composer, feed |
| 003 | [phase-05-designed-screens](003-phase-05-designed-screens/README.md) | Do the five prototype-less Phase 5 surfaces (stories strip, story viewer, story publish flow, community create/edit/archive form, pin-a-story flow) read as the prototype's own language in light/dark under any tenant brand? | approved (provisional) by the product owner, 2026-09-23 — designer review is a follow-up (D-33); the gate is now open and the six tasks across 05-04, 05-05, 05-06 and 05-08 are unblocked | phase-05, design-review, D-33, UI-04, stories, communities |
| 004 | [phase-05.2-designed-screens](004-phase-05.2-designed-screens/README.md) | Do the seven prototype-less Phase 05.2 surfaces (Início row with the one tenant circle and its seen ring, community row, manage-highlights screen, edit sheet with cover and add-stories steps, highlight sheet in checklist and single-select modes, the composer's "Destaque" row, the viewer's "Destacar" pill) read as the prototype's own language in light/dark under any tenant brand? | approved (provisional) by the product owner, 2026-09-25 — designer review is a follow-up (D-33); the gate is now open and the 12 UI tasks across plans 05.2-04..05.2-10 are unblocked | phase-05.2, design-review, D-33, UI-04, highlights, stories |
| 005 | [phase-05.3-designed-screens](005-phase-05.3-designed-screens/README.md) | Do the six prototype-less Phase 05.3 Reels surfaces (the lane row with "Todos" plus community lanes, overflowing and hidden; the rail with share added last; the caption collapsed with "… mais" and expanded over the darker veil; the paused and autoplay-blocked badge; the empty and error states; the desktop 9:16 column with the up/down buttons beside it) read as the prototype's own language over video, on mobile and desktop, under any tenant brand? | approved (provisional) by the product owner, 2026-09-26 — designer review is a follow-up (D-33); the gate is now open and the UI tasks across plans 05.3-05..05.3-08 are unblocked | phase-05.3, design-review, D-33, UI-04, reels |
| 006 | [phase-06-designed-screens](006-phase-06-designed-screens/README.md) | Do the six prototype-less Phase 6 Events surfaces (create/edit form, the "Vou" / "Não vou" pair and action zone, code entry inside the ported ticket, the online "Entrar" variant and its refusal screens, the Início "Próximo evento" card, the Participantes screen) and the three proto deltas (chips + grid replacing the rails, the pill rule, the cancelled treatment) read as the prototype's own language in light/dark under any tenant brand? | approved (provisional) by the product owner, 2026-09-27 — designer review is a follow-up (D-33); the gate is now open and the six UI tasks across plans 06-03..06-08 are unblocked | phase-06, design-review, D-33, UI-04, events |
| 007 | [phase-07-designed-screens](007-phase-07-designed-screens/README.md) | Do the nine prototype-less Phase 7 surfaces (staff inbox, desktop split, soft-ask card, push switch row, InstallHint push variant, member thread header and greeting, actor-less and removed notification rows, comment highlight, dot badge) and the two proto deltas read as the prototype's own language in light/dark under any tenant brand? | pending | phase-07, design-review, D-33, UI-04, notifications, push, chat |
| 008 | [phase-08.2-designed-screens](008-phase-08.2-designed-screens/README.md) | Do the seven prototype-less Phase 08.2 store surfaces (the Loja grid with the "Todos · Comprados · Arquivados" chips, the product page, the purchase pop-up and its "Compra concluída" success state, the locked community page with the sample post, fading placeholders, count line, top section and product-choice sheet, the "Exclusiva" and "Produto arquivado" list-card tags, the product form with the lock warning, "Compradores" with "Conceder acesso") read as the prototype's own language in light/dark under any tenant brand? | pending | phase-08.2, design-review, D-33, UI-04, store |
| 009 | [phase-08.3-designed-screens](009-phase-08.3-designed-screens/README.md) | Do the prototype-less Phase 08.3 school admin surfaces (the Configurações "Cursos" row; the `/cursos` hub with the Cursos · Trilhas · Lives area tabs, the status chips and the three admin lists; the course form; the course page with the publish zone and the curriculum editor — modules and lessons with arrows, the sequential lock, the processing pills and the publish-blocked notice; the lesson form with the five video states, "Aula aberta" and the materials; the category manager; the track form with the course picker and order; the live form with cancel and the replay picker; the confirmations and toasts) read as the prototype's own language in light/dark under any tenant brand, at 320 and 390px? | approved (provisional) by the product owner, 2026-10-13 — designer review is a follow-up (D-33); the gate is now open and the UI tasks across plans 08.3-06..08.3-11 are unblocked | phase-08.3, design-review, D-33, UI-04, D-417, courses |
| 010 | [phase-08.5-designed-screens](010-phase-08.5-designed-screens/README.md) | Do the prototype-less Phase 08.5 member school surfaces (the member live page with its countdown, join window, replay, cancelled and exclusive states; the course page's buy section and lock notices and the lesson lock page; "Ver como aluno" with the preview banner; the new "Exige concluir a aula anterior" switch; the product page's unlock list and "Compra concluída" with courses and lives; Reels as a TopBar icon) read as the prototype's and the store's own language in light/dark under any tenant brand, at 320 and 390px? | pending | phase-08.5, design-review, D-33, UI-04, D-417, courses, members |
| 011 | [phase-08.6-designed-screens](011-phase-08.6-designed-screens/README.md) | Do the prototype-less Phase 08.6 member area surfaces (the six course notices in the bell and their push banners; Início's empty school and hidden sections; the neutral live-now row; the locked next-live card with one product, several products, none for sale and a store failure; the reminder toggle on Início and on the live page; the admin preview's disabled toggle and the banner on the area page; Trilhas with several tracks and the "Bloqueada" step; Progresso without certificates and its empty card; the admin "Reativar live" and the reworded cancel dialog; the loading and error states of the three new tabs; the underline-vs-pills area-row comparison) read as the prototype's and the 08.5 school screens' own language in light/dark under any tenant brand, at 320 and 390px? | pending | phase-08.6, design-review, D-33, UI-04, D-417, courses, members, notifications |
| 012 | [phase-09-designed-screens](012-phase-09-designed-screens/README.md) | Do the prototype-less Phase 09 Rede social surfaces (the Início · Explorar row with "Encontrar pessoas" as a button, as an icon below 360px and absent for the moderator; Explorar with its three empty states, the member's own post and the moderator's view and removal; the "Siga para ver" locked post screen and the mid-session refusal; the profile counts block, the private Seguidores and Seguindo lists and the split directory row; the member composer with photos, video states and limit refusals; the platform `social` row with its requires-Feed note, enable confirmation and media limits sheet; the comment notice, the moderation log sentence, member videos in Reels and the Administrador badge by audience) and the [proto] Seguir / Seguindo button, counts and person row read as the prototype's own language in light/dark under any tenant brand, at 320 and 390px? | approved (provisional) by the product owner, 2026-10-19 — designer review is a follow-up (D-33); the gate is now open and the UI tasks across plans 09-08..09-13 are unblocked | phase-09, design-review, D-33, UI-04, social, explorar, follow, member-posts |
| 013 | [phase-09.1-designed-screens](013-phase-09.1-designed-screens/README.md) | Do the prototype-less Phase 09.1 payments surfaces (the Pagamentos admin screen with its Configuração · Acessos · Eventos tabs — the Integração card, the access products and the "Exigir assinatura para entrar" switch with its confirmation and release checkbox, the Acessos rows and sheets, the Eventos list and "Liberar manualmente"; the "Sua assinatura não está ativa" screen; the "Seu acesso ainda não foi liberado" notice on sign-up, login and join; the Membros "Assinatura pendente" pill, chip and sheet note; the product form "Pagamento" block; the gateway-mode "Comprar" and "Indisponível"; the "Compra confirmada" bell row and push; the platform "Pagamentos" row) read as the prototype's own language and the Membros and Loja screens, in light/dark under any tenant brand, at 320 and 390px? | pending | phase-09.1, design-review, D-33, UI-04, D-417, payments |
| 014 | [phase-09.2-designed-screens](014-phase-09.2-designed-screens/README.md) | As telas novas do banco por tenant — o campo 'Código do projeto' do Dados (com o bloco de acesso manual), a linha 'Projeto' do resumo e a tarefa 'Preparar o banco de dados' da confirmação; a aba Banco com a visão geral (estado, projeto, esquema), a Preparação (etapa que falhou e 'Tentar de novo') e as Credenciais; a coluna Banco e o filtro 'Banco com problema' da lista de tenants; o selo 'Banco: Atrasado' do cabeçalho; e as telas 'Comunidade em atualização' e 'Comunidade em preparação' — leem como a própria linguagem do painel e das telas de acesso suspenso, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-09.2, design-review, D-33, UI-04, D-417, database-per-tenant |
| 015 | [phase-09.4-designed-screens](015-phase-09.4-designed-screens/README.md) | As telas novas do projeto do cliente — a escolha 'Projeto da plataforma / Projeto do cliente' e o campo do token (com a data de vencimento e o 'Como criar o token') no Dados do Novo tenant; as linhas Dono e Organização da aba Banco; o cartão 'Token de acesso' com os sete estados; a folha 'Substituir token'; e os selos 'Token: …' do cabeçalho e da lista — leem como a própria linguagem do painel aprovado no sketch 014, em claro e escuro, em 320 e 390px? | pending | phase-09.4, design-review, D-33, UI-04, D-417, customer-token |
| 016 | [phase-12-designed-screens](016-phase-12-designed-screens/README.md) | As telas novas do formulário de perfil — o construtor do admin (lista de perguntas, ordenar, resumo e exportação), a folha da pergunta com os 13 tipos e os estados bloqueados, as perguntas arquivadas, a tela de completar o perfil com os 13 controles, o aviso e 'Minhas respostas' no perfil, as respostas no perfil de outro membro e na visão da equipe, e a linha do módulo no painel — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-12, design-review, D-417, UI-04, profile-form |
| 017 | [phase-13-designed-screens](017-phase-13-designed-screens/README.md) | As telas novas do app nativo — a splash, as telas de sem internet, de atualizar e de bloqueio, a folha de ativar notificações, as linhas de notificação e de bloqueio nas Configurações, a leitura do feed sem internet, o cadeado no lugar do preço, a exclusão de conta, a aba App do painel e as telas de denunciar e bloquear — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-13, design-review, D-417, UI-04, native-app, D-616 |
| 018 | [phase-12.1-designed-screens](018-phase-12.1-designed-screens/README.md) | As telas novas de etapas e perguntas condicionais do formulário de perfil — o construtor com cartões de etapa, a condição dentro da folha da pergunta, os selos de condicional e de 'abre perguntas', as listas de recusa, a prévia que segue etapas e condições, o formulário do membro em etapas com 'Avançar', o aviso antes de apagar respostas e a edição em uma só rolagem com os títulos — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-12.1, design-review, D-635, D-417, UI-04, profile-form, steps, conditions |
| 019 | [phase-12.2-designed-screens](019-phase-12.2-designed-screens/README.md) | As telas novas de ramos condicionais do formulário de perfil — os blocos de ramo recuados no construtor, a folha do ramo e o campo 'Ramo' da pergunta, 'Criar ramo', 'Desfazer ramo' e 'Arquivar ramo', as listas de recusa agrupadas por ramo, o Fluxo em árvore vertical, e o bloco de perguntas que abre de uma vez no formulário do membro — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px, e deixam o admin responder 'quem vê esta pergunta?' de relance? | pending | phase-12.2, design-review, D-650, D-417, UI-04, profile-form, branches, flow |
| 020 | [phase-10-designed-screens](020-phase-10-designed-screens/README.md) | As telas novas das publicações dos membros — a fila de stories em Explorar com o círculo do próprio membro e o '+', o menu e a exclusão no visualizador, a tela de publicar story do membro com o destino e o aviso de visibilidade, a seleção de destaques, a entrada 'Criar comunidade' com o aviso de limite, o 'Criada por' no card e no cabeçalho, os controles só do criador na comunidade, as confirmações do criador e do moderador com as três linhas novas do registro, o campo de limite no painel e os estados com a Rede social desligada ou o criador bloqueado — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-10, design-review, D-33, D-365, UI-04, social, member-stories, member-communities |
| 021 | [phase-10.1-designed-screens](021-phase-10.1-designed-screens/README.md) | As telas novas do ingresso pago do evento — a seção Ingresso do formulário com os estados bloqueado, módulo desligado e não conectado, a etiqueta Pago e o preço no cartão e na capa, a zona de ação com Comprar ingresso, Esgotado, Vendas encerradas e Venda indisponível, o bloco Presença confirmada e a troca ao vivo, as portas fechadas do Entrar e do check-in, as marcas de origem em Participantes com a folha Liberar presença, as linhas de ingresso em Eventos recentes com a liberação manual e a linha do sino — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-10.1, design-review, D-33, D-365, D-417, UI-04, event-tickets, kiwify |
| 022 | [phase-10.2-designed-screens](022-phase-10.2-designed-screens/README.md) | As telas novas da abertura das inscrições do evento — o cartão e a capa com a etiqueta Em breve e a contagem curta, a zona da página com os três blocos de dias, horas e minutos, a data exata e a troca sozinha para Comprar ingresso, as variantes da contagem, a contagem até o evento para quem já tem presença, o campo Abertura das inscrições na seção Ingresso do formulário com os estados bloqueado, data passada e erros, as marcas Antes da abertura em Participantes e em Eventos recentes e a nota do leitor de tela — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-10.2, design-review, D-33, D-365, D-417, UI-04, event-opening, countdown |
| 023 | [phase-12.4-designed-screens](023-phase-12.4-designed-screens/README.md) | As telas novas do chamado no suporte — a abertura do chamado pelo membro com as categorias e o assunto, a barra do chamado e o ciclo de vida na conversa do membro, Meus chamados, a linha do sino, a caixa da equipe com abas, filtros e a linha do chamado, a barra e as ações da equipe com diálogos e folhas, a folha de detalhes e histórico e o cartão Atendimentos por assunto do painel do dono — leem como a própria linguagem do protótipo, em claro e escuro, sob qualquer marca de tenant, em 320 e 390px? | pending | phase-12.4, design-review, D-33, D-365, D-417, UI-04, support-cases, chat, owner-panel |
| 024 | [phase-12.5-designed-screens](024-phase-12.5-designed-screens/README.md) | As telas novas da mensagem de voz no chat — o campo de mensagem com o microfone e a gravação, o envio e as falhas, o player no balão (estados, velocidade, contraste sob a marca Amarelo), a conversa com vários áudios, o membro e a equipe com mensagens de voz, as prévias e o push, o leitor de tela e os padrões a confirmar — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 39 quadros em 7 grupos; aprovação pendente (só o Igor escreve a linha `approved`). | pending | phase-12.5, design-review, voice-messages, chat |
| 025 | [phase-11-designed-screens](025-phase-11-designed-screens/README.md) | As telas novas das mensagens diretas, do bloqueio entre membros e das denúncias — a lista Conversas e o balão do topo, a conversa com as faixas fechada, de quem bloqueou e de membro removido, 'Enviar mensagem' no perfil e na linha de Membros, as folhas de denunciar e bloquear nos cinco assuntos, a fila de denúncias com os quatro assuntos novos e as linhas do sino — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 64 quadros em cinco grupos; aprovação pendente (só o Igor escreve a linha `approved`). | pending | phase-11, design-review, D-33, D-365, D-417, UI-04, direct-messages, reports, D-616 |
| 026 | [phase-11.1-designed-screens](026-phase-11.1-designed-screens/README.md) | As telas novas das permissões de quem comprou, por produto, numa comunidade — as cinco caixas Curtir, Comentar, Compartilhar, Postar na comunidade e Postar story sob cada comunidade do produto, a chave "Aberto a compradores" na folha de editar destaque e a pílula "Compradores" na lista, o que o membro vê quando um controle some (a linha de ações do post, a folha de comentários, os botões de publicar, o "+" da faixa de stories, os Reels), o fluxo de story do comprador só em destaques abertos, o fluxo de publicação pela página da comunidade e a recusa neutra — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 47 quadros em cinco grupos mais três de nota; aprovação pendente (só o Igor escreve a linha `approved`). | pending | phase-11.1, design-review, D-33, D-365, D-417, UI-04, buyer-permissions, store, highlights |
| 027 | [phase-12.6-designed-screens](027-phase-12.6-designed-screens/README.md) | As telas novas da grade de publicações no perfil — a grade de três por linha (medidas no celular e no desktop, esqueleto, carregando mais, erros, uma ou duas publicações), os tipos de tile (foto, carrossel, vídeo, texto na cor da marca, link, arquivo e o tile só do autor com Processando e Falha no vídeo, com o glifo e o foco sobre qualquer foto e sob o Amarelo), o bloco Siga para ver as publicações, a célula Publicações da linha de contagens (com cadeado, sozinha para o administrador, em esqueleto), os vazios do dono e do visitante e a página inteira do perfil — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 37 quadros em sete grupos; aprovação pendente (só o Igor escreve a linha `approved`). | pending | phase-12.6, design-review, D-33, D-365, D-417, UI-04, profile-grid, social, feed |
| 028 | [phase-12.7-designed-screens](028-phase-12.7-designed-screens/README.md) | As telas novas de fixar publicações no próprio perfil — a linha Fixar no perfil e Desafixar do perfil na folha do menu da publicação (nos dois textos, em 320 e 390px, claro e escuro, gravando, depois de uma falha e as folhas em que a linha não existe), os avisos de fixada, desafixada, do limite (na cor da marca, sob o Amarelo claro e o Marinho escuro) e de falha, o limite em quatro passos, o tile fixado de cada tipo com o chip no canto de cima à esquerda (com e sem o chip da direita, sobre foto branca, preta e cheia, sob as cinco marcas, com a legenda de 1, 3 e 2.000 caracteres e com o foco e o toque) e a grade com as fixadas primeiro (de zero a três, a releitura depois de escrever, a fixada que quem olha não abre e o bloco de bloqueio) — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 34 quadros em seis grupos, com duas demonstrações interativas; aprovação pendente (só o Igor escreve a linha `approved`). | pending | phase-12.7, design-review, D-33, D-365, D-417, UI-04, profile-grid, pinned-posts, social, feed |
| 029 | [phase-12.8-designed-screens](029-phase-12.8-designed-screens/README.md) | As telas novas da busca de publicações pela lupa do header — a lupa na barra do celular e no cabeçalho do desktop (a 320, 360, 375, 390, 396 e 412px com a aritmética medida no navegador, a escada densa só com cinco ou mais slots, o sino com contador ao lado, o menu da área, a lupa movida ou oculta pelo administrador), a página /busca (a dica com campo vazio e com 1 ou 2 caracteres, o esqueleto enquanto lê, os resultados a 390 e 320px em claro e escuro e na coluna de 680px, o fim da lista, a linha de nova tentativa, o nada encontrado com um termo de 80 caracteres, o erro da primeira leitura, a volta do post com o termo na URL e o campo com o teclado aberto), o destaque do termo na legenda (uma e várias ocorrências, a janela depois do corte de 100 caracteres, dentro de um link, com quebras de linha, acentos, sob as cinco marcas e quando a web não acha), as notas de leitor de tela, ordem de foco e quem vê a lupa, e os doze padrões A-UI-1 a A-UI-12 a confirmar — leem como a linguagem do protótipo em claro e escuro, sob qualquer marca, em 320 e 390px? 45 quadros em seis grupos, com três demonstrações interativas; aprovação provisória do Igor em 2026-12-01 (linha `approved` gravada pelo Claude por instrução dele; as duas perguntas dos achados 5 e 6 foram decididas em 2026-12-01, D-944). | pending | phase-12.8, design-review, D-33, D-365, D-417, UI-04, search, topbar, highlight, feed |

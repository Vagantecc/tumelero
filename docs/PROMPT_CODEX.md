# Prompt para o Codex — Desdobrador de peças (Tumelero / Verão 2026)

> Cole este texto inteiro como primeira mensagem no Codex, rodando **no Mac** dentro do clone do
> repositório `Vagantecc/tumelero`, branch `claude/desdobrador-plan-m0`.

---

## 0. Papel e objetivo

Você vai **consertar, otimizar e terminar** o "desdobrador": um programa que, a partir de um **key
visual (KV) aprovado em PSD**, gera automaticamente todas as peças de uma campanha nos apps da Adobe
(Photoshop, InDesign e, para facas, Illustrator) e entrega **arquivos editáveis**, seguindo as
premissas de design das peças-diretriz.

Resultado esperado de um comando:

```
desdobrador run --campanha verao-2026 --formatos diretrizes   # primeiro as 4 diretrizes
desdobrador run --campanha verao-2026 --formatos todos        # depois, todo o catálogo
```

→ `outputs/<campanha>/<formato>/` com PSD em camadas (digitais), INDD + IDML + PDF/X-1a + pacote
(impressos), prévias PNG e uma prancha `previa_<lote>.jpg` com todas as peças do lote.

Antes de escrever código: **leia os arquivos do projeto** (lista na seção 3), rode os testes, rode o
pipeline nas 4 diretrizes e **olhe as prévias geradas**. A partir delas, faça uma lista de bugs
(complete a seção 7) e só então corrija.

---

## 1. Regras de trabalho (obrigatórias)

1. **Tudo local no Mac.** Nada de serviços pagos ou nuvem (Firefly Services fica só como interface,
   sem implementação). Use as licenças Creative Cloud instaladas (Photoshop 2026/2027, InDesign
   2026/2027, Illustrator 2026/2027), Node 22, Python 3 + `psd-tools`, ffmpeg.
2. **Economia de tokens.** Não imprima arquivos grandes, JSON de job inteiros nem PNGs em base64.
   Prefira scripts que resumem (contagens, caminhos, diffs curtos). Gere imagens de prévia pequenas
   (≤ 1400 px) para inspeção visual. Um comando por etapa, com saída resumida.
3. **Não invente decisões de design.** Se faltar uma decisão (cor, texto, posição que o KV não
   define), pergunte. As decisões já tomadas estão na seção 4: não pergunte de novo.
4. **Inputs nunca entram no git** (KV, MIV, fotos). Só código, configs e derivados pequenos.
5. **Commit + push** no branch `claude/desdobrador-plan-m0` ao fim de cada etapa, com mensagem em
   português explicando o que mudou e por quê.
6. **Fluxo de aprovação:** gere primeiro só as 4 peças-diretriz, mostre a prancha de prévias e
   espere aprovação antes de desdobrar o resto do catálogo.
7. **Nunca altere documentos que o usuário tem abertos** no Photoshop/InDesign. Localize o documento
   do KV pelo caminho/nome, nunca use `app.activeDocument` sem conferir.
8. Apple Events (`osascript` → Photoshop/InDesign) **não funcionam dentro de sandbox**. Rode os
   adapters com permissão para controlar os apps; os apps precisam estar abertos (`open -a`).

---

## 2. Ambiente e estado atual

- Repositório: `Vagantecc/tumelero`, branch `claude/desdobrador-plan-m0`
  (último commit relevante: `14a443f`, motor por zonas). Monorepo TypeScript (Node ≥ 20, pnpm,
  vitest, zod, yaml, tsx). `npm test` / `npx vitest run` (64 testes passando),
  `npx tsc -p tsconfig.json --noEmit`.
- KV aprovado (fora do git): `/Users/serafini/Downloads/Verão tumelero/kv_verão 1.psd`
  (558 MB, RGB, 8611×6269, 4 pranchetas). Na mesma pasta: `gimmick verão.psd`,
  `logo tumelero.ai`, `Verão_img hero.jpg/.tif`, PNGs dos KVs (`kv_principal.png`,
  `kv_vertical.png`, `KV_horizontal.png`) e `poses joão com os produtos.png`.
- Diretório de inputs configurável: `DESDOBRADOR_INPUTS` (padrão no Mac: `~/Downloads`).
- Fonte **Objektiv Mk3** está ativa no InDesign (todos os pesos, verificado).
- Saídas da última rodada (com defeitos): `~/Downloads/desdobrador/outputs/verao-2026/`.

---

## 3. Arquivos a ler antes de agir

| Arquivo | Conteúdo |
|---|---|
| `PLAN.md` | arquitetura, marcos M0–M7, riscos técnicos, **seção 8 = decisões do cliente** |
| `formats/catalog.yaml` | todos os formatos, regras (escala, ppi, legibilidade, GIF), diretrizes |
| `brands/tumelero/brand.yaml` | cores (Pantone/CMYK/RGB), tipografia, logo, linguagem |
| `brands/tumelero/swatches/*.ase` | swatches CMYK (impressão) e RGB (digital) |
| `campaigns/verao-2026/campaign.yaml` | KVs, papéis das camadas, regras de composição, pendências |
| `campaigns/verao-2026/especificacao-imagens.md` | o que cada diretriz deriva, pixels por peça |
| `packages/core/src/model/*.ts` | schemas zod (brand, catalog, campaign) |
| `packages/core/src/layout/derive.ts` | arquétipo, escala 1:10, geometria de impressão, ppi, nomes de arquivo |
| `packages/core/src/layout/retarget.ts` | **motor de retarget** (prancheta mais próxima + zonas) |
| `tools/diretriz.py` | extrai pranchetas → elementos por papel (`diretriz.json`) |
| `tools/layouts.ts` | roda o motor por formato e gera o **job** para os adapters |
| `packages/adapters/photoshop/desdobrar.jsx` | adapter Photoshop (ExtendScript) |
| `packages/adapters/indesign/impresso.jsx` | adapter InDesign (impressos 1:10) |
| `packages/adapters/run.sh` | chama os apps via `osascript` |
| `tools/ingest_psd.py`, `apps/cli`, `apps/ui` | ingestão, CLI e UI local (leitura) |

---

## 4. Decisões já tomadas (não perguntar de novo)

### 4.1 Produção
- **Todo impresso em escala 1:10** (sufixo `_E1-10` no nome), com links a **300 ppi medidos no
  documento** (= 30 ppi no tamanho final). Sem upscale. Peças vistas a < 5 m (banner, pórtico,
  móbile, cubo, triedro) geram **ALERTA** "ver de perto", sem bloquear.
- **PDF/X-1a**, perfil **CMYK Coated FOGRA39 (ISO 12647-2:2004)**; digitais em **RGB sRGB
  IEC61966-2.1**. O `.icc` não vai para o git (caminho configurável).
- **Pantone como cor de processo** com o CMYK do MIV (swatches `model=PROCESS`, `space=CMYK`).
- Entregáveis **editáveis**:
  - digitais: **PSD com camadas**, smart objects, estilos e **texto vivo** + PNG/JPG/GIF;
  - impressos: **INDD + pacote (`packageForPrint`) + IDML + PDF/X-1a + prévia PNG**. O PSD entra
    como **link**; o texto do conceito é **texto vivo em Objektiv Mk3** no InDesign.
- Antes de qualquer job no InDesign, **verificar se a Objektiv Mk3 está ativa**. Se não estiver,
  parar e avisar (nunca trocar de fonte).
- Nome de arquivo: `TUM_<CAMPANHA>_<FASE>_<PECA>_<LxA><un>[_F|_V][_E1-10]_v<NN>.<ext>`.
- Prévia ≤ 30 MB e ≥ 2000 px no maior lado.

### 4.2 Peças-diretriz
4 composições de referência, uma por arquétipo (`catalog.yaml → diretrizes`). Os demais formatos
derivam da diretriz do seu arquétipo.

| Arquétipo (L ÷ A) | Diretriz |
|---|---|
| ultra-horizontal (> 4) | **lona 800×80 cm** |
| horizontal (1,4–4) e Banner L | **lona 420×130 cm** |
| quase-quadrado (0,8–1,4) | **banner 100×120 cm** |
| vertical (0,4–0,8) e ultravertical (< 0,4) | **big tower 300×600 px** |

### 4.3 Campanha Verão (aprovada em 01/12)
- KV aprovado: `kv_verão 1.psd`, lettering **"VERÃO DE OFERTAS"**, conceito **"Dias de sol, casa
  renovada e muitas ofertas."** (Objektiv Mk3 **Black**, caixa alta, tracking 25; 1ª parte branca,
  "MUITAS OFERTAS." em amarelo **RGB 254-208-4**). As outras duas linhas criativas do
  `campaign.yaml` ficam só como histórico.
- Pranchetas: `kv_principal` 4000×2250 (H 16:9), `kv_vertical` 2250×4000 (V 9:16),
  `KV_horizontal` 4000×700 (ultra-H 5,7:1). `poses joão com os produtos` é prancha de assets
  (não é diretriz).
- Papéis das camadas confirmados pelo cliente em `campaign.yaml → kvs[0].papeis` (correções da
  heurística). Camadas nomeadas `@papel` no PSD têm prioridade.
- Na vertical, o logo existe mas está **escondido atrás do lettering**: nas peças derivadas, o
  **logo deve aparecer** (`logo_vertical_visivel: true`).
- **Lonas grandes:** bloco azul + **foto aplicada num canto**. O lettering pode avançar sobre a
  foto. **Sem slogan** nesta campanha. O conceito entra como texto (exceção à regra de 7 palavras).
- Sem oferta/produto/CTA no KV: os GIFs de 3 frames ainda não têm conteúdo para F2/F3. Pergunte
  antes de inventar.

### 4.4 Marca (resumo do `brand.yaml`)
- Azul **PANTONE 2145 C** CMYK 100/89/0/19, RGB 7/43/171 (#072BAB), 60%; laranja **PANTONE 152 C**
  CMYK 7/67/100/0, RGB 229/121/63 (#E5793F), 30%; branco, 10%.
- Tipografia só **Objektiv Mk3** (Regular→Black). Proibidas nas peças: Mk1, Cabinet Grotesk,
  Poppins, Raleway, Open Sans, Open Sauce One, Minion Pro.
- Logo: sempre o **vetor oficial** (nunca recomposto com texto); 5 variantes de cor; área de
  segurança = altura da casa; tamanho mínimo provisório H 30 mm / 80 px, V 18 mm / 48 px.
  Por arquétipo: quase-quadrado só H; vertical permite H e V (preferida H).
- Legibilidade: caixa-alta ≥ 25 mm a cada 10 m de distância de leitura; apoio ≥ 60% disso;
  digital ≥ 10 px.
- Linguagem: tratamento **"tu"** (alertar "você/seu/sua").

---

## 5. Catálogo completo (tamanho final)

**Impressos (InDesign, CMYK, 1:10):**

| id | medida | faces | sangria / segurança | observação |
|---|---|---|---|---|
| banner-100x120 | 100×120 cm | 2 (F/V) | 5 / 10 mm | distância 3 m |
| lona-250x260 | 250×260 cm | 1 | 30 / 50 mm | lonas: 8–15 m |
| lona-300x70 · 400x70 · 470x90 · 600x70 · 800x80 · 800x100 · 420x130 | idem | 1 | 30 / 50 mm | foto no canto nas ultra-horizontais |
| portico-130x50 | 130×50 cm | 2 | 5 / 10 mm | visto dos dois lados |
| adesivo-vitrine-700x150 | 700×150 cm | 1 | 10 / 10 mm | lado de fora do vidro, sem espelhar |
| mobile-50x50 | 50×50 cm | 2 | 5 / 10 mm | **faca especial**: silhueta gimmick+lettering, offset 4 mm, ângulo ≥ 30° (Illustrator) |
| cubo-40 | 4 faces de 40×40 cm | 1 | 5 / 10 mm, dobra 15 mm | faca gabarito "cubo", arte contínua |
| triedro-40x160 | 3 faces de 40×160 cm | 1 | 5 / 10 mm, dobra 15 mm | faca gabarito "triedro" |

Faca/vinco: swatches spot `Faca`/`Vinco` com sobreimpressão, layer `FACA` travado no topo.

**Digitais (Photoshop, RGB):**

| id | px | saída | observação |
|---|---|---|---|
| a4-digital | 2480×3508 | png, jpg | conteúdo só no cabeçalho 2480×591 |
| banner-rodape | 900×64 | png ≤ 5 MB | |
| banner-l | 1920×1080 | png com alfa ≤ 5 MB | template especial: janela transparente 1378×773, coluna direita 542×773 (foto, QR/CTA), faixa inferior 1920×307 (marca, título, subtítulo, assinaturas) |
| capa-facebook | 820×360 | jpg, png | área segura 640×360 (x 90) |
| GIFs ≤ 150 KB, 10 s, loop infinito, 3 frames (F1 conceito 4 s, F2 oferta/produto 3 s, F3 marca/CTA 3 s) | ret-medio 300×250 · superbanner-d 728×90 · superbanner-m 320×50 · megabanner-d 949×90 · megabanner-m 320×50 · billboard-d 970×250 · billboard-m 320×100 · mega-billboard-d 1200×250 · mega-billboard-m 320×100 · **big-tower 300×600** · sticky-d 1200×150 · sticky-m 320×100 · parallax-d 1200×400 · parallax-m 320×480 · parallax-in-text 700×700 (área útil 700×350, y 175) | gif | otimização: lossy 20→200, cores 256→32, por último remover frames intermediários (o último nunca) |
| pedagio | 208×416 | mp4 + png das telas | H.264 High, 30 fps, 8000 kbps, yuv420p, 10 s (T1 4 s, T2 3 s, T3 3 s), corte seco; variantes tumelero, sika, hydronorth, garthen, lynus |

Grupos da apresentação: PDV, FOLHETO, BANNERS (DIGITAIS), PEÇAS TRANSMISSÃO, PEDÁGIO, CAPA FACEBOOK.

---

## 6. Pipeline (como deve funcionar)

```
KV.psd ──(tools/diretriz.py)──► diretriz.json  (pranchetas → elementos: papel, caminho do layer, bbox)
       ──(motor retarget)────► layout por formato (unidades do alvo, transformação afim por elemento)
       ──(tools/layouts.ts)──► job.json (px p/ Photoshop; mm p/ InDesign; caminhos absolutos)
       ──(photoshop/desdobrar.jsx)─► PSD por formato: DUPLICA os layers originais (smart objects,
                                     estilos, clipping, texto vivo), posiciona, salva PSD/PNG/JPG/GIF;
                                     extrai estilos do texto (texto.json)
       ──(indesign/impresso.jsx)───► INDD 1:10 com sangria, PSD como link, texto vivo Objektiv Mk3,
                                     swatches Pantone de processo, PDF/X-1a, IDML, prévia, pacote
       ──(validador)───────────────► validacao.json + relatorio (ppi, cores ΔE, fontes, peso, contraste)
```

Papéis: `fundo` (cover), `faixa` (estica na largura), `imagem` (foto), `lettering`, `texto`, `logo`,
`apoio` (acompanha outro elemento). Hierarquia: **lettering > texto > logo**.

O motor atual tem dois modos:
1. **Prancheta sem divisão** (foto de fundo inteira): escolhe a prancheta de proporção mais
   próxima, fundo em cover, faixas esticadas, demais em escala uniforme com âncoras, área segura e
   resolução de sobreposição.
2. **Prancheta dividida (zonas)**: foto num lado, **divisória** (onda / barra ondulada) e bloco
   azul + conteúdo no outro. A zona da foto recebe a foto em cover; a divisória fica presa à borda
   da foto; o conteúdo entra em grupos rígidos (lockups do aprovado), com o arranjo da prancheta
   mais adequada à zona.

---

## 7. Bugs e lacunas conhecidos (verifique, complete e corrija)

**Retorno do cliente sobre as prévias (prioridade máxima):**
1. **Elementos sobrepostos** e **respiro insuficiente** entre lettering, texto e logo.
2. A **linha curva (divisória) tem de ficar exatamente na divisão entre a foto e o azul.**
3. **Lona 420×130:** lettering "VERÃO DE OFERTAS" pequeno demais, **foto desenquadrada**, logo
   "perdido" longe do lettering.
4. **Big tower:** **foto deslocada** e **elementos muito próximos**.
5. **Lona 800×80:** emenda vertical no azul (vinheta tratada como divisória; o motor já foi corrigido
   no `14a443f`, mas o job no Mac não foi regerado), canto branco do bloco azul rotacionado,
   lettering e texto pequenos para a área disponível.

**Técnicos encontrados:**
6. Enquadramento da foto é só por centro. Use **ponto focal real**: detecção do assunto ("Selecionar
   assunto" do Photoshop via Action Manager/batchPlay, ou `rembg`/U²-Net/`smartcrop.js` localmente)
   e enquadre o mascote. Para áreas muito largas, use **Expansão generativa** do Photoshop (local,
   com a licença) em vez de ampliar demais a foto.
7. `layer.resize()` **não escala estilos de camada** (sombra, traçado). Use a transformação do
   Action Manager com escala de estilos, ou `scaleEffects`.
8. **Máscaras de grupo** se perdem ao duplicar layers soltos (só o clipping é preservado). Duplique
   o grupo inteiro quando houver máscara, ou recrie a máscara.
9. Os bboxes do `psd-tools` incluem áreas transparentes e formas rotacionadas. Use os bounds reais
   do Photoshop (`boundsNoEffects`) e, se preciso, um passo de medição no próprio Photoshop para
   gravar no `diretriz.json`.
10. No InDesign, o **logo vai rasterizado dentro do PSD**. Nos impressos, coloque o **vetor oficial**
    (`logo tumelero.ai` / logos extraídos do MIV) como link separado, na cor certa.
11. Texto no InDesign: hoje quebra a linha antes do trecho em outra cor e desliga a hifenização.
    Respeite as quebras do KV, ajuste o corpo à caixa sem passar dos mínimos de legibilidade e
    verifique se o resultado bate com o PSD.
12. O PSD de 558 MB é reaberto a cada rodada. Mantenha-o aberto e reutilize; processe vários
    formatos por chamada.
13. Transferência de job: tudo roda no Mac, então gere o job localmente com `npx tsx tools/layouts.ts`
    (não copie JSON manualmente).
14. **Não implementado ainda:** `area_conteudo`/`area_segura` (Facebook, A4, parallax in text),
    template **Banner L**, faces 2 (frente/verso hoje duplicam a mesma arte), **facas** (cubo,
    triedro, móbile), **GIF de 3 frames** (hoje 1 frame), **pedágio MP4**, **validador**,
    apresentação Google Slides, CLI `desdobrador run` integrando tudo.
15. Classificação de papéis é heurística: prefira nomes `@papel` no PSD; mantenha as correções de
    `campaign.yaml`.
16. Revise o nome de saída (`TUM_VERAO_VERAO_...`: campanha e fase iguais) e confirme a regra.

---

## 8. Critérios de qualidade (aceite visual)

Uma peça só passa se:
- a composição é **reconhecível como o KV aprovado** (mesmos lockups, mesma hierarquia);
- **nada se sobrepõe** sem que se sobrepusesse no aprovado; respiro mínimo entre blocos ≥ 50% da
  altura do menor elemento vizinho;
- o **lettering é o maior elemento** e ocupa a maior área possível na zona de conteúdo;
- a **divisória** fica sobre a borda da foto e **não sobra canto branco, emenda ou faixa
  descoberta**;
- a **foto está enquadrada no assunto** (mascote/produto inteiro, sem cortar cabeça);
- textos e logo ficam **dentro da área segura** e acima dos tamanhos mínimos;
- os arquivos abrem **editáveis** (smart objects, texto vivo, links, swatches nomeados).

Gere a prancha `previa_<lote>.jpg`, inspecione cada peça com esses critérios e corrija antes de
mostrar ao usuário.

---

## 9. Ordem de trabalho sugerida

1. Ler os arquivos, rodar os testes, rodar as 4 diretrizes, inspecionar as prévias, listar os bugs.
2. Corrigir o motor (itens 1–5, 6, 9) com testes que reproduzam cada defeito.
3. Corrigir os adapters (7, 8, 10, 11, 12) e criar um comando único local
   (`desdobrador run ...`) que gera job → Photoshop → InDesign → prancha de prévias.
4. Mostrar a prancha das 4 diretrizes e **esperar aprovação**.
5. Implementar o que falta (item 14) e desdobrar o catálogo inteiro, em lotes por arquétipo, com
   prancha de prévias por lote.
6. Validador e relatório; README com "como rodar" e "como cadastrar marca/campanha".

Sugestões de apoio open source (todas locais): `rembg` ou U²-Net (assunto da foto),
`smartcrop.js` (recorte), `kiwi.js` (restrições de layout/Cassowary), `gifsicle` (GIF), ffmpeg
(MP4). Avalie antes de adotar; não adicione dependência pesada sem ganho claro.

**Alternativa recomendada** se o automático não chegar ao nível do KV: aceitar as 4 diretrizes
diagramadas **à mão** por um designer (PSD/INDD com camadas `@papel`) como fonte, e usar o
desdobrador só para derivar os outros formatos de cada diretriz (diferença de proporção pequena).

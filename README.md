# Desdobrador de peças Adobe — HOC

Desdobra uma campanha a partir do KV-mestre em todas as peças impressas e digitais,
valida contra o MIV da marca e monta a apresentação de aprovação. Plano completo: [`PLAN.md`](PLAN.md).

## Uso rápido
```bash
pnpm install
pnpm desdobrador check --campaign aniversario-black-2026   # valida as configs
pnpm desdobrador formats                                   # catálogo com escala, ppi e arquétipo
pnpm desdobrador swatches                                  # gera os .ase da marca
pnpm desdobrador formato-novo --base lona-300x70 --nome Lona --largura 500 --altura 60
pnpm desdobrador campanha-nova --nome "Inverno" --fases "lancamento,saldao"
pnpm test
pnpm ui                                                     # interface local → http://localhost:5173
```

Para a interface mostrar o KV: `python3 tools/ingest_psd.py <kv.psd> <campanha>` (requer `pip install psd-tools`).

Inputs (KV, MIV, facas) ficam fora do git, numa pasta do Google Drive. Aponte com
`DESDOBRADOR_INPUTS` (ver `.env.example`). Os scripts Adobe rodam num Mac com
InDesign/Photoshop/Illustrator e a Objektiv Mk3 ativa.

## Primeira rodada do Verão 2026 no Mac

Na raiz do projeto, instale as dependências e prepare o Python local.

```bash
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install psd-tools PyYAML Pillow
```

Abra Photoshop e InDesign e ative a Objektiv Mk3 Black. O comando verifica a
fonte e a configuração de PDF/X-1a no InDesign antes de iniciar o Photoshop.
Na primeira execução, o macOS pode pedir permissão ao Terminal para
controlar os dois apps.

Por padrão, o PSD aprovado e o logo vetorial são lidos de
`~/Downloads/Verão tumelero/` (`kv_verão 1.psd` e `logo tumelero.ai`).
Se a origem for outra, informe a pasta que contém `Verão tumelero` com
`--inputs`, ou informe o PSD diretamente com `--kv`. O logo é procurado
ao lado desse PSD e também pode ser especificado com `--logo`.

```bash
pnpm desdobrador run --campanha verao-2026 --formatos diretrizes \
  --saida "/caminho/escolhido/para/o/lote" --python .venv/bin/python
```

A pasta recebe uma subpasta por formato, `previa_diretrizes.jpg` e os logs.
O comando preserva arquivos existentes e recusa nomes de saída que já estejam
ocupados. Abra a prancha e confira a composição das quatro diretrizes antes
de iniciar outro lote.

O Big Tower gera um GIF estático com o conceito até a campanha ter conteúdo
para os outros dois quadros. No banner 100×120, frente e verso usam a mesma
composição. Formatos que exigem faca ou vídeo ainda precisam de um fluxo próprio.
Para conferir apenas a geometria, acrescente `--somente-job`. Para usar uma
extração existente, passe `--diretriz /caminho/diretriz.json`.

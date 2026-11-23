#!/usr/bin/env bash
# Baixa os arquivos de config/fontes.yaml para $DESDOBRADOR_INPUTS/drive/<pasta>/ (pula os já baixados
# com o mesmo tamanho). Requer que a pasta do Drive esteja compartilhada por link.
# Uso: tools/sync_drive.sh [pasta]      ex.: tools/sync_drive.sh verao
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
INPUTS="${DESDOBRADOR_INPUTS:-$ROOT/inputs}"
python3 - "$ROOT/config/fontes.yaml" "${1:-}" <<'PY' | while IFS=$'\t' read -r pasta id nome bytes; do
import sys, yaml
cfg = yaml.safe_load(open(sys.argv[1]))
for key, p in cfg['drive']['pastas'].items():
    if sys.argv[2] and key != sys.argv[2]: continue
    for a in p['arquivos']: print(f"{key}\t{a['id']}\t{a['nome']}\t{a.get('bytes', 0)}")
PY
  dest="$INPUTS/drive/$pasta"; mkdir -p "$dest"
  if [ -f "$dest/$nome" ] && [ "$(wc -c < "$dest/$nome" | tr -d ' ')" = "$bytes" ]; then echo "= $pasta/$nome"; continue; fi
  curl -sSL --fail -o "$dest/$nome.part" "https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t"
  mv "$dest/$nome.part" "$dest/$nome"; echo "↓ $pasta/$nome"
done

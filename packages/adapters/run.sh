#!/bin/zsh
# Roda os adapters Adobe no Mac via osascript.
#   packages/adapters/run.sh photoshop <job.json> [ids|todos]
#   packages/adapters/run.sh indesign  <job.json> [ids|todos]
# Precisa rodar fora do sandbox do Claude Code (Apple Events) e com o app aberto.
set -e
here=${0:A:h}
app=$1; job=${2:A}; sel=${3:-todos}
case $app in
  photoshop)
    osascript -e "with timeout of 14400 seconds" \
      -e "tell application id \"com.adobe.Photoshop\" to do javascript file (POSIX file \"$here/photoshop/desdobrar.jsx\") with arguments {\"$job\", \"$sel\"}" \
      -e "end timeout" ;;
  indesign)
    osascript -e "with timeout of 14400 seconds" \
      -e "tell application id \"com.adobe.InDesign\" to do script (POSIX file \"$here/indesign/impresso.jsx\") language javascript with arguments {\"$job\", \"$sel\"}" \
      -e "end timeout" ;;
  *) echo "uso: run.sh photoshop|indesign <job.json> [ids]"; exit 1 ;;
esac

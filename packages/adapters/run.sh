#!/bin/zsh
# Roda os adapters Adobe no Mac via Apple Events.
set -e
here=${0:A:h}
if (( $# < 2 )); then
  print -u2 'uso: run.sh photoshop|indesign <job.json> [ids|todos]'
  exit 1
fi
app=$1 job=${2:A} sel=${3:-todos}
case $app in
  photoshop)
    osascript - "$here/photoshop/desdobrar.jsx" "$job" "$sel" <<'APPLESCRIPT'
on run argv
  set scriptFile to POSIX file (item 1 of argv)
  set scriptArgs to items 2 thru 3 of argv
  with timeout of 14400 seconds
    tell application id "com.adobe.Photoshop" to do javascript file scriptFile with arguments scriptArgs
  end timeout
end run
APPLESCRIPT
    ;;
  indesign)
    osascript - "$here/indesign/impresso.jsx" "$job" "$sel" <<'APPLESCRIPT'
on run argv
  set scriptFile to POSIX file (item 1 of argv)
  set scriptArgs to items 2 thru 3 of argv
  with timeout of 14400 seconds
    tell application id "com.adobe.InDesign" to do script scriptFile language javascript with arguments scriptArgs
  end timeout
end run
APPLESCRIPT
    ;;
  *)
    print -u2 'uso: run.sh photoshop|indesign <job.json> [ids|todos]'
    exit 1
    ;;
esac

#!/bin/sh
# Packages the add-on as dist/meeting-alerts.xpi, leaving out development files.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/meeting-alerts.xpi
zip -r -X -q dist/meeting-alerts.xpi \
  manifest.json background.js schedule.js shared.js meeting-links.js \
  settings alert sounds api
echo "Built dist/meeting-alerts.xpi"

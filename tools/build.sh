#!/bin/sh
# Packages the add-on as dist/meeting-alerts-<version>.xpi, with the version
# from manifest.json, leaving out development files.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./manifest.json').version")
package="dist/meeting-alerts-$version.xpi"
mkdir -p dist
rm -f dist/meeting-alerts*.xpi
zip -r -X -q "$package" \
  manifest.json background.js schedule.js shared.js meeting-links.js \
  settings alert sounds api
echo "Built $package"

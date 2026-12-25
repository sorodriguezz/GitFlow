#!/usr/bin/env bash
# Whether all that went wrong in a run of GitHub Actions is that it had no machine for some job.
#   GH_REPO=owner/repository scripts/no-machine.sh <run> <attempt>
set -euo pipefail

jobs=$(gh api "repos/$GH_REPO/actions/runs/$1/attempts/$2/jobs?per_page=100" \
  --jq '.jobs[] | select(.conclusion == "failure" or .conclusion == "cancelled") | "\(.id) \(.runner_id // 0) \(.name)"')
[ -n "$jobs" ] || { echo "No falló ningún trabajo"; exit 1; }

while read -r id runner name; do
  # A job somebody cancelled has no machine either: only GitHub's own words tell them apart.
  if [ "$runner" != 0 ] || ! gh api "repos/$GH_REPO/check-runs/$id/annotations" --jq '.[].message' | grep -q 'not acquired by Runner'; then
    echo "$name: no es por falta de máquina"
    exit 1
  fi
  echo "$name: GitHub no tenía una máquina libre"
done <<< "$jobs"

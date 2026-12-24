#!/usr/bin/env bash
# Find (or create) the database and write its id into wrangler.toml.
set -euo pipefail
find_id() { npx wrangler d1 list --json | node -e 'const l=JSON.parse(require("fs").readFileSync(0));process.stdout.write(l.find(d=>d.name==="gold-brick")?.uuid||"")'; }
id=$(find_id)
if [ -z "$id" ]; then npx wrangler d1 create gold-brick >/dev/null; id=$(find_id); fi
test -n "$id"
sed -i "s/^database_id = \"[^\"]*\"/database_id = \"$id\"/" wrangler.toml

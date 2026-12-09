#!/usr/bin/env bash
#
# Filter: SQL from `pg_restore -f -` on stdin, the same SQL on stdout without
# PlanetScale's `pg_attver` column option.
#
# PlanetScale Postgres stamps columns with an attribute option, and pg_dump
# carries it over as
#
#   ALTER TABLE ONLY public."t" ALTER COLUMN rev SET (pg_attver=562858882104);
#
# Vanilla Postgres rejects it ("unrecognized parameter "pg_attver""), so
# verify-snapshot.sh restores through this. A statement that sets only
# pg_attver is dropped; one that sets other options too keeps them. Every other
# line passes through untouched, and COPY data is never rewritten.
set -euo pipefail

exec awk '
  in_copy { print; if ($0 == "\\.") in_copy = 0; next }
  /^COPY .* FROM stdin;$/ { print; in_copy = 1; next }
  /^ALTER TABLE .* ALTER COLUMN .* SET \(.*pg_attver=[0-9]+.*\);$/ {
    line = $0
    gsub(/pg_attver=[0-9]+, /, "", line)
    gsub(/, pg_attver=[0-9]+/, "", line)
    gsub(/pg_attver=[0-9]+/, "", line)
    if (line ~ / SET \(\);$/) next
    print line
    next
  }
  { print }
'

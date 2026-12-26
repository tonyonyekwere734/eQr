#!/bin/sh
set -e
if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  echo "Applying committed migrations"
  npx prisma migrate deploy
elif [ "$ALLOW_DB_PUSH" = "1" ]; then
  echo "WARNING: no migrations found, syncing with db push (throwaway local use only)."
  npx prisma db push --skip-generate
else
  echo "No migrations found. Create them with 'npx prisma migrate dev --name init', commit prisma/migrations,"
  echo "or set ALLOW_DB_PUSH=1 for a throwaway local database."
  exit 1
fi
npx prisma db seed

#!/bin/sh
# Starts Trackr in its container as the unprivileged "postgres" user rather than root (Tests' PostgreSQL won't run
# as root anyway). Data written by versions that ran as root is handed over once.
set -e
if [ "$(id -u)" = 0 ]; then
  mkdir -p /data
  if [ -n "$(find /data -xdev ! -user postgres -print -quit)" ]; then
    echo "Giving /data to the trackr process's user (once)…"
    chown -R postgres:postgres /data
  fi
  exec su-exec postgres "$@"
fi
exec "$@"

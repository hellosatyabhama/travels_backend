#!/usr/bin/env bash
# Recreates the disposable isolated test database (name must end in _test).
docker exec sb_travels_postgres psql -U sb_admin -d postgres -q -c "DROP DATABASE IF EXISTS sb_travels_test WITH (FORCE)" -c "CREATE DATABASE sb_travels_test"

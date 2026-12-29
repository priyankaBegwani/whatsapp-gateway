#!/bin/sh
# Supply dedicated local test roles. The suite creates and drops only its random test database.
set -eu
: "${TEST_ADMIN_URL:?set TEST_ADMIN_URL}"
: "${TEST_RUNTIME_URL:?set TEST_RUNTIME_URL}"
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build

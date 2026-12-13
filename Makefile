.DEFAULT_GOAL := help

.PHONY: help install setup dev run build build-vercel db-migrate db-seed check typecheck test browser-install test-ui eval eval-browser eval-live eval-followups eval-baseline eval-langfuse

help:
	@printf '%s\n' \
	  'make setup           Install dependencies, create .env, migrate, and seed' \
	  'make dev             Start Sphere with file watching' \
	  'make run             Build and start Sphere' \
	  'make check           Type-check, build, and run Node tests' \
	  'make eval            Run provider-free agent evaluations' \
	  'make browser-install Install Playwright Chromium' \
	  'make test-ui         Run focused browser checks' \
	  'make eval-browser    Run the full browser suite' \
	  'make eval-live       Run live-model agent evaluations' \
	  'make eval-followups  Run live multi-turn evaluations' \
	  'make eval-baseline   Compare Julie with Direct Luna' \
	  'make eval-langfuse   Run and report backend evaluations' \
	  'make install         Install dependencies from the lockfile' \
	  'make build           Build the browser bundle' \
	  'make build-vercel    Build a static preview with an API proxy' \
	  'make db-migrate      Apply the PostgreSQL schema' \
	  'make db-seed         Load the fictional sales fixture'

.env:
	cp -n .env.example .env

install:
	npm ci

setup: install .env
	npm run db:migrate
	npm run db:seed-demo

dev:
	npm run dev

run:
	npm start

build:
	npm run build

build-vercel:
	npm run build:vercel

db-migrate:
	npm run db:migrate

db-seed:
	npm run db:seed-demo

check: typecheck test

typecheck:
	npm run typecheck

test:
	npm test

browser-install:
	npx playwright install chromium

test-ui:
	npm run test:ui

eval:
	npm run eval

eval-browser eval-live eval-followups eval-baseline eval-langfuse:
	npm run eval:$(@:eval-%=%)

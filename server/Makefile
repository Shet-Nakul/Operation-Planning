IMAGE := operation-planning-server:local
CONTAINER := operation-planning-server-app
PORT ?= 3000
APP_TIMEZONE ?= Asia/Kolkata
ENV_FILE ?= .env
DOCKER_ENV := .env.docker
TESTS := $(wildcard scripts/*.test.cjs)

.DEFAULT_GOAL := help

.PHONY: help build up down stop restart logs ps health shell clean clean-image clean-all \
	install dev typecheck test migrate migrate-status seed seed-docker

help: ## Show available commands
	@awk 'BEGIN {FS = ":.*## "; printf "Usage: make <target> [PORT=3000] [ENV_FILE=.env]\n\nTargets:\n"} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-15s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

## ---- Docker -------------------------------------------------------------

build: ## Build the API image
	docker build --tag $(IMAGE) .

# The container can't reach the host as localhost, so build a copy of $(ENV_FILE)
# with localhost/127.0.0.1 (Postgres, solver websockets) pointed at the host and
# surrounding quotes removed (docker --env-file keeps quotes literally).
$(DOCKER_ENV): $(ENV_FILE)
	@test -f $(ENV_FILE) || { echo "$(ENV_FILE) not found: create it first (see CLAUDE.md, Environment)"; exit 1; }
	@grep -Ev '^[[:space:]]*(#|$$)' $(ENV_FILE) \
		| sed -e 's/^\([A-Za-z_][A-Za-z0-9_]*\)="\(.*\)"$$/\1=\2/' \
		      -e "s/^\([A-Za-z_][A-Za-z0-9_]*\)='\(.*\)'$$/\1=\2/" \
		      -e 's#@localhost\([:/]\)#@host.docker.internal\1#g' -e 's#@127\.0\.0\.1\([:/]\)#@host.docker.internal\1#g' \
		      -e 's#//localhost\([:/]\)#//host.docker.internal\1#g' -e 's#//127\.0\.0\.1\([:/]\)#//host.docker.internal\1#g' \
		> $@
	@echo "Wrote $@ from $(ENV_FILE)"

up: build $(DOCKER_ENV) ## Build and start the API in the background (migrates and seeds an empty DB)
	@if docker container inspect $(CONTAINER) >/dev/null 2>&1; then \
		docker rm --force $(CONTAINER); \
	fi
	docker run --detach --name $(CONTAINER) --restart unless-stopped \
		--add-host host.docker.internal:host-gateway \
		--env-file $(DOCKER_ENV) \
		--env PORT=3000 --env BINDING_ADDRESS=0.0.0.0 --env NODE_ENV=production \
		--env APP_TIMEZONE=$(APP_TIMEZONE) \
		--publish $(PORT):3000 $(IMAGE)

down: ## Stop and remove the API container
	@set -e; \
	containers=$$(docker ps --all --quiet --filter name=^/$(CONTAINER)$$); \
	if [ -n "$$containers" ]; then \
		docker rm --force $$containers; \
	else \
		echo "Container $(CONTAINER) is not present"; \
	fi

stop: ## Stop the API without removing its container
	docker stop $(CONTAINER)

restart: ## Restart the API container
	docker restart $(CONTAINER)

logs: ## Follow API logs
	docker logs --follow $(CONTAINER)

ps: ## Show API container status
	docker ps --all --filter name=^/$(CONTAINER)$$

health: ## Check that the API answers (Swagger UI at /api-docs/)
	curl --fail --silent --show-error --output /dev/null --write-out "HTTP %{http_code}\n" http://localhost:$(PORT)/api-docs/

shell: ## Open a shell in the running API container
	docker exec --interactive --tty $(CONTAINER) sh

clean: down ## Remove the API container and the generated .env.docker
	rm -f $(DOCKER_ENV)

clean-image: clean ## Remove the API container and image
	docker image rm $(IMAGE)

clean-all: clean-image ## Remove the API container, image and generated files

## ---- Local development (no Docker) ---------------------------------------

install: ## Install dependencies and generate the Prisma client
	npm ci
	npx prisma generate

dev: ## Run the API with hot reload (uses .env)
	npm run dev

typecheck: ## Type-check the code
	npx tsc --noEmit -p tsconfig.json

test: ## Run the test scripts (scripts/*.test.cjs)
	node --test $(TESTS)

migrate: ## Apply pending database migrations (uses DATABASE_URL from .env)
	npx prisma migrate deploy

migrate-status: ## Show which migrations are applied
	npx prisma migrate status

SERVER_CONTAINER ?= operation-planning-server-1

seed: ## Seed an empty database from .env (RESET=1 rebuilds the Riverside seed organization)
	npm run seed -- $(if $(RESET),--reset,)

seed-docker: ## Same, inside a running server container (SERVER_CONTAINER=..., RESET=1 rebuilds it)
	docker exec $(SERVER_CONTAINER) node dist/db/db-starter-seed.js $(if $(RESET),--reset,)

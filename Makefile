# SPDX-FileCopyrightText: Contributors to the Gardener project
#
# SPDX-License-Identifier: Apache-2.0

ifneq (,$(filter build push release,$(MAKECMDGOALS)))
  REGISTRY                      := europe-docker.pkg.dev/gardener-project/snapshots/gardener
  DASHBOARD_IMAGE_REPOSITORY    := $(REGISTRY)/dashboard
  TAG                           := $(shell cat ./VERSION)-$(shell ./scripts/git-version)
  PUSH_LATEST_TAG               := true
endif

.PHONY: help
help: ## Display this help.
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_0-9-]+:.*?##/ { printf "  \033[36m%-13s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)

.PHONY: lint
lint: ## Run eslint against code.
	@yarn lint:hack
	@yarn workspaces foreach --all --parallel --no-private run lint

.PHONY: lint-sarif
lint-sarif: ## Run eslint and output in sarif format.
	@yarn lint:hack:sarif
	@yarn workspaces foreach --all --parallel --no-private run lint-sarif

.PHONY: test
test: ## Run tests.
	@yarn test:hack
	@yarn workspaces foreach --all --parallel --no-private run test

.PHONY: test-cov
test-cov: ## Run tests with coverage.
	@yarn test:hack:cov
	@yarn workspaces foreach --all --parallel --no-private run test --coverage

.PHONY: build
build: ## Build the Gardener Dashboard.
	@echo "Building docker images with version and tag $(TAG)"
	@docker build -t $(DASHBOARD_IMAGE_REPOSITORY):$(TAG)    -t $(DASHBOARD_IMAGE_REPOSITORY):latest    -f Dockerfile --target dashboard .

.PHONY: push
push: ## Push the Gardener Dashboard to the registry.
	@if ! gcloud config configurations list              | tail -n +2 | awk '{ print $$1 }' | grep -q -F "gardener"; then echo "Activation of gcloud configuration \"gardener\" failed";                                    false; fi
	@if ! docker images $(DASHBOARD_IMAGE_REPOSITORY)    | tail -n +2 | awk '{ print $$2 }' | grep -q -F "$(TAG)";   then echo "$(DASHBOARD_IMAGE_REPOSITORY) version $(TAG) is not yet built. Please run 'make build'";    false; fi
	@gcloud config configurations activate gardener
	@docker push $(DASHBOARD_IMAGE_REPOSITORY):$(TAG);
	@if [[ "$(PUSH_LATEST_TAG)" == "true" ]]; then \
		docker push $(DASHBOARD_IMAGE_REPOSITORY):latest; \
	fi

.PHONY: release
release: build push ## Build and Push the Gardener Dashboard.

.PHONY: verify
verify: ## Run verification script locally (linting, tests, dependencies).
	@echo "Running verification script"
	@./hack/verify

##@ IronCore local development

IRONCORE_NODE_BIN := $(HOME)/.local/ironcore-dashboard/node-v24.22.1-$(shell uname -s | tr A-Z a-z)-$(shell uname -m | sed 's/x86_64/x64/')/bin
IRONCORE_YARN     := $(IRONCORE_NODE_BIN)/node $(shell pwd)/.yarn/releases/yarn-4.17.1.cjs
IRONCORE_VIEWER   ?= gardener.cloud:viewer:your-email@example.com

.PHONY: ironcore-backend
ironcore-backend: ## Start the IronCore-in-a-Box backend (port 3031, developer mode when credentials exist).
	@PATH=$(IRONCORE_NODE_BIN):$$PATH $(IRONCORE_YARN) node hack/ironcore-local.mjs

.PHONY: ironcore-frontend
ironcore-frontend: ## Start the IronCore-in-a-Box frontend (port 8446). Run alongside ironcore-backend.
	@PATH=$(IRONCORE_NODE_BIN):$$PATH $(IRONCORE_YARN) workspace @gardener-dashboard/frontend serve --mode ironcore-local --host 127.0.0.1 --port 8446 --strictPort

.PHONY: ironcore-dev-backend
ironcore-dev-backend: ## Start the Dev viewer backend (port 3032). Set IRONCORE_VIEWER to override identity.
	@PATH=$(IRONCORE_NODE_BIN):$$PATH $(IRONCORE_YARN) node hack/ironcore-dev.mjs $(IRONCORE_VIEWER)

.PHONY: ironcore-dev-frontend
ironcore-dev-frontend: ## Start the Dev viewer frontend (port 8447). Run alongside ironcore-dev-backend.
	@PATH=$(IRONCORE_NODE_BIN):$$PATH IRONCORE_BACKEND_PORT=3032 $(IRONCORE_YARN) workspace @gardener-dashboard/frontend serve --mode ironcore-local --host 127.0.0.1 --port 8447 --strictPort

.PHONY: ironcore-renew
ironcore-renew: ## Renew the Local developer writer token (1-year TokenRequest, verifies RBAC UIDs).
	@PATH=$(IRONCORE_NODE_BIN):$$PATH $(IRONCORE_YARN) node hack/ironcore-local-developer.mjs renew \
		$(HOME)/.config/ironcore-dashboard/development-20261109/operator.json \
		$(HOME)/.config/ironcore-dashboard/development-20261109

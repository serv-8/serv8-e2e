# SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
# SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
# SPDX-License-Identifier: Apache-2.0

# Makefile — serv8-e2e (e2e repo, RS §4.5)
#
# Self-contained dev controls for THIS e2e suite. It drives the five serv8 apps
# and the BFF proxy through a real browser, plus a set of protocol-level specs
# that speak the same /proxy/{service}/ path - never a service port and never
# `psql` (DESIGN.md §9). Platform setup happens in tests/global-setup.ts via the
# sentin8-cli binary.
SHELL := /bin/bash

TREE_ROOT := $(abspath ../..)
CLI_DIR := $(TREE_ROOT)/sentin8/sentin8-cli
CLI_BIN := $(firstword $(wildcard $(CLI_DIR)/target/debug/sentin8-cli))
ifeq ($(CLI_BIN),)
CLI_BIN := $(shell command -v sentin8-cli 2>/dev/null)
endif
ifneq ($(CLI_BIN),)
CLI_EXPORT := SENTIN8_CLI_BIN="$(CLI_BIN)"
endif

.PHONY: help install lint guard test test-all report clean

help: ## Show this help
	@echo "serv8-e2e (Playwright e2e)"
	@grep -E '^[a-z-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

install: ## npm ci + Chromium download
	@npm ci
	@npx playwright install chromium

lint: ## tsc --noEmit type-check
	@npx tsc --noEmit

guard: ## Fail if any spec reaches outside the UI/BFF proxy
	@npx tsx scripts/guard-no-backdoor.ts

test: lint guard ## Type-check, run the guard, then the full suite
	@$(CLI_EXPORT) npm test

test-all: test ## Alias for test

report: ## Open the last run's HTML report
	@npx playwright show-report

clean: ## Remove run artifacts
	@rm -rf test-results playwright-report .tmp .e2e-state.json node_modules

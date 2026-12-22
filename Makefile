AIDBOX_LICENSE_ID ?=

# Unit test files run in separate bun processes. Keep this at 1 unless the
# package cache is already warm: on a cold cache several processes install the
# same FHIR package set into the same directory at once and corrupt it. The
# speedup is within noise anyway — the heavy tests are IO-bound and throttle
# each other, so concurrent jobs do not shorten the critical path.
TEST_JOBS ?= 1
# bun ignores the `timeout` key in bunfig.toml, so pass it on the command line:
# generation-heavy tests exceed the 5s default once jobs compete for CPU.
TEST_TIMEOUT ?= 30000

TYPECHECK = bunx tsc --noEmit

TEST_ARG ?=

VERSION = $(shell cat package.json | grep version | sed -E 's/ *"version": "//' | sed -E 's/",.*//')

.PHONY: all generate-types lint lint-fix lint-unsafe typecheck \
	test \
	prepare-aidbox-runme test-all-example-generation test-other-example-generation \
	test-on-the-fly-example test-on-the-fly-norge-r4 test-on-the-fly-kbv-r4 test-on-the-fly-ccda \
	test-on-the-fly-kbv-condition-diagnosis test-on-the-fly-r4-r5-r6-encounter-converter \
	test-typescript-r4-us-core-example test-typescript-custom-packages-example \
	test-mustache-java-r4-example \
	test-csharp-sdk generate-python-r4-us-core-sdk \
	python-r4-us-core-test-setup \
	test-python-sdk test-python-r4-us-core-example \
	test-on-the-fly-python-r4-r5-r6-encounter-converter \
	test-on-the-fly-csharp-r4-r5-r6-encounter-converter

all: test test-typescript-r4-us-core-example test-typescript-custom-packages-example lint-unsafe test-all-example-generation

generate-types:
	bun run scripts/generate-types.ts

lint:
	bunx biome check

lint-fix:
	bunx biome check --write

lint-unsafe:
	bunx biome check --write --unsafe

typecheck:
	$(TYPECHECK)

test: typecheck
	@find test -name "*.test.ts" | sort | \
		xargs -P $(TEST_JOBS) -I{} sh -c 'out=$$(bun test $(TEST_ARG) --timeout $(TEST_TIMEOUT) "$$1" 2>&1); st=$$?; printf "==> %s\n%s\n" "$$1" "$$out"; [ $$st -eq 0 ] || exit 255' _ {}

prepare-aidbox-runme:
	@if [ ! -f "example/docker-compose.yaml" ]; then \
    echo "Download docker-compose.yaml to run Aidbox and set BOX_ROOT_CLIENT_SECRET to <SECRET>"; \
    if [ -n "***" ]; then \
        curl -s https://aidbox.app/runme/l/*** | sed 's/BOX_ROOT_CLIENT_SECRET: .*/BOX_ROOT_CLIENT_SECRET: <SECRET>/' > examples/docker-compose.yaml; \
    else \
      	curl -s https://aidbox.app/runme/fscg | sed 's/BOX_ROOT_CLIENT_SECRET: .*/BOX_ROOT_CLIENT_SECRET: <SECRET>/' > examples/docker-compose.yaml; \
        echo "WARN: Open http://localhost:8080 and add Aidbox license"; \
    	fi; \
	fi
	@docker compose -f examples/docker-compose.yaml up --wait

test-all-example-generation: test-other-example-generation test-typescript-r4-us-core-example test-typescript-custom-packages-example
	bun run examples/csharp/generate.ts
	bun run examples/mustache/mustache-java-r4-gen.ts
	bun run examples/python-r4-us-core/generate.ts

test-other-example-generation: test-on-the-fly-example

test-on-the-fly-example: test-on-the-fly-norge-r4 test-on-the-fly-kbv-r4 test-on-the-fly-kbv-condition-diagnosis test-on-the-fly-ccda test-on-the-fly-r4-r5-r6-encounter-converter

test-on-the-fly-norge-r4: typecheck
	bun run examples/on-the-fly/norge-r4/generate.ts
	$(TYPECHECK) --project examples/on-the-fly/norge-r4/tsconfig.json
	bun test $(TEST_ARG) ./examples/on-the-fly/norge-r4/

test-on-the-fly-kbv-r4: typecheck
	bun run examples/on-the-fly/kbv-r4/generate.ts
	$(TYPECHECK) --project examples/on-the-fly/kbv-r4/tsconfig.json
	bun test $(TEST_ARG) ./examples/on-the-fly/kbv-r4/

test-on-the-fly-kbv-condition-diagnosis: typecheck
	bun run examples/on-the-fly/kbv-condition-diagnosis/generate.ts
	$(TYPECHECK) --project examples/on-the-fly/kbv-condition-diagnosis/tsconfig.json

test-on-the-fly-ccda: typecheck
	bun run examples/on-the-fly/ccda/generate.ts
	$(TYPECHECK) --project examples/on-the-fly/ccda/tsconfig.json
	bun test $(TEST_ARG) ./examples/on-the-fly/ccda/

test-on-the-fly-r4-r5-r6-encounter-converter: typecheck
	bun run examples/on-the-fly/r4-r5-r6-encounter-converter/generate.ts
	$(TYPECHECK) --project examples/on-the-fly/r4-r5-r6-encounter-converter/tsconfig.json
	bun test $(TEST_ARG) ./examples/on-the-fly/r4-r5-r6-encounter-converter/

test-typescript-r4-us-core-example: typecheck
	bun run examples/typescript-r4-us-core/generate.ts
	$(TYPECHECK) --project examples/typescript-r4-us-core/tsconfig.json
	bun test $(TEST_ARG) ./examples/typescript-r4-us-core/

test-typescript-custom-packages-example: typecheck
	bun run examples/typescript-custom-packages/generate.ts
	$(TYPECHECK) --project examples/typescript-custom-packages/tsconfig.json
	bun test $(TEST_ARG) ./examples/typescript-custom-packages/

test-mustache-java-r4-example: typecheck
	bun run examples/mustache/mustache-java-r4-gen.ts
	$(TYPECHECK) --project examples/mustache/tsconfig.examples-mustache.json
	mvn -f examples/mustache/mustache-java-r4-output/pom.xml clean test --batch-mode --no-transfer-progress

test-csharp-sdk: typecheck prepare-aidbox-runme
	$(TYPECHECK) --project examples/csharp/tsconfig.json
	bun run examples/csharp/generate.ts
	cd examples/csharp && dotnet restore
	cd examples/csharp && dotnet build
	cd examples/csharp && dotnet test

CSHARP_ENCOUNTER_CONVERTER_EXAMPLE=./examples/on-the-fly/csharp-r4-r5-r6-encounter-converter

# Not part of test-on-the-fly-example, which needs no .NET.
test-on-the-fly-csharp-r4-r5-r6-encounter-converter: typecheck
	$(TYPECHECK) --project $(CSHARP_ENCOUNTER_CONVERTER_EXAMPLE)/tsconfig.json
	bun run $(CSHARP_ENCOUNTER_CONVERTER_EXAMPLE)/generate.ts
	cd $(CSHARP_ENCOUNTER_CONVERTER_EXAMPLE) && dotnet test

PYTHON=python3.13
PYTHON_R4_US_CORE_EXAMPLE=./examples/python-r4-us-core

generate-python-r4-us-core-sdk:
	$(TYPECHECK) --project examples/python-r4-us-core/tsconfig.json
	bun run examples/python-r4-us-core/generate.ts

python-r4-us-core-test-setup:
	@if [ ! -d "$(PYTHON_R4_US_CORE_EXAMPLE)/venv" ]; then \
		cd $(PYTHON_R4_US_CORE_EXAMPLE) && \
		$(PYTHON) -m venv venv && \
		. venv/bin/activate && \
		pip install -r fhir_types/requirements.txt; \
	fi
	@if [ ! -x "$(PYTHON_R4_US_CORE_EXAMPLE)/venv/bin/ruff" ]; then \
		$(PYTHON_R4_US_CORE_EXAMPLE)/venv/bin/pip install -r $(PYTHON_R4_US_CORE_EXAMPLE)/requirements-test.txt; \
	fi

# Offline: mypy + ruff on generated code and Python assets + profile/bundle/extension/serialization tests (no Aidbox required).
test-python-r4-us-core-example: typecheck generate-python-r4-us-core-sdk python-r4-us-core-test-setup
	cd $(PYTHON_R4_US_CORE_EXAMPLE) && \
	     . venv/bin/activate && \
	     mypy .

	cd $(PYTHON_R4_US_CORE_EXAMPLE) && \
	     . venv/bin/activate && \
	     ruff check --isolated --select F401,F811,F841,I fhir_types ../../assets/api/writer-generator/python

	cd $(PYTHON_R4_US_CORE_EXAMPLE) && \
	     . venv/bin/activate && \
	     python -m pytest --ignore=test_sdk.py -v

# Live SDK client tests via the fhirpy AsyncFHIRClient (require Aidbox).
test-python-sdk: typecheck prepare-aidbox-runme generate-python-r4-us-core-sdk python-r4-us-core-test-setup
	cd $(PYTHON_R4_US_CORE_EXAMPLE) && \
	     . venv/bin/activate && \
	     python -m pytest test_sdk.py -v

PYTHON_ENCOUNTER_CONVERTER_EXAMPLE=./examples/on-the-fly/python-r4-r5-r6-encounter-converter

# Not part of test-on-the-fly-example, which needs no Python.
test-on-the-fly-python-r4-r5-r6-encounter-converter: typecheck
	$(TYPECHECK) --project $(PYTHON_ENCOUNTER_CONVERTER_EXAMPLE)/tsconfig.json
	bun run $(PYTHON_ENCOUNTER_CONVERTER_EXAMPLE)/generate.ts
	@if [ ! -x "$(PYTHON_ENCOUNTER_CONVERTER_EXAMPLE)/venv/bin/ruff" ]; then \
		cd $(PYTHON_ENCOUNTER_CONVERTER_EXAMPLE) && \
		$(PYTHON) -m venv venv && \
		venv/bin/pip install -r fhir_types/requirements.txt -r requirements-test.txt; \
	fi
	cd $(PYTHON_ENCOUNTER_CONVERTER_EXAMPLE) && \
	     . venv/bin/activate && \
	     mypy . && \
	     ruff check --isolated --select F401,F811,F841,I . && \
	     python -m pytest -v

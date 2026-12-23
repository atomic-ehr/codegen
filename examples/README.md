# Examples

This directory contains working examples demonstrating the capabilities of Atomic FHIR Codegen.

## Available Examples

### TypeScript Generation

- **[typescript-r4-us-core/](typescript-r4-us-core/)** - FHIR R4 core + US Core type generation with profile classes
  - `generate.ts` - Generates TypeScript interfaces for FHIR R4 core and US Core 8.0.1 in one tree
  - Resource creation, base R4 profiles (bodyweight, blood pressure), and bundle composition
  - US Core profiles with type-safe race/ethnicity/birth-sex extensions and observation slicing

- **[typescript-custom-packages/](typescript-custom-packages/)** - Feeding packages from sources other than the registry
  - `generate.ts` - Runs two input mechanisms: local unpublished StructureDefinitions from disk (`.localStructureDefinitions()`) and a remote TGZ package by URL (`.fromPackageRef()`, SQL-on-FHIR ViewDefinition)
  - Demonstrates dependency resolution with FHIR R4/R5 core and tree shaking

### Python Generation

- **[python-r4-us-core/](python-r4-us-core/)** - Python/Pydantic models for FHIR R4 core + US Core profiles
  - `generate.ts` - Generates R4 models and US Core profiles in one tree with the default `fhirpy` async client
  - US Core profile classes (Patient, blood pressure, body weight) with typed accessors and race/ethnicity/birth-sex extensions
  - Plain-model JSON contract (`to_json` / `from_json`, polymorphic `Bundle` parsing, `extra="forbid"` validation) covered by `test_serialization.py`
  - `fhirpy` `AsyncFHIRClient` demo ([python-r4-us-core/demo.py](python-r4-us-core/demo.py)), exercised by `test_sdk.py`

### C# Generation

- **[csharp/](csharp/)** - C# class generation
  - `generate.ts` - Generates C# classes with custom namespace
  - Includes static files for base functionality
  - Includes integration tests with Aidbox FHIR server

The C# integration tests require an Aidbox FHIR server:

```bash
# Start Aidbox server
docker compose up

# In another terminal, run the C# tests
cd examples/csharp
dotnet test
```

See [examples/csharp/README.md](csharp/README.md) for detailed setup instructions.

### Template-Based Generation

- **[mustache/](mustache/)** - Java generation with Mustache templates
  - `mustache-java-r4-gen.ts` - Generates Java code using Mustache templates
  - Full Maven project structure with post-generation hooks
  - Demonstrates template-driven code generation for any language or format

### On-the-Fly Generation

These examples pull packages from the FHIR registry and generate types on-the-fly (generated types are gitignored and regenerated on CI).

- **[on-the-fly/norge-r4/](on-the-fly/norge-r4/)** - Norwegian FHIR profiles (Grunndata, no-basis, SFM)
  - `generate.ts` - Fetches multiple Norwegian FHIR packages from Simplifier
  - Demonstrates `preprocessPackage` for fixing package metadata and dependency injection

- **[on-the-fly/kbv-r4/](on-the-fly/kbv-r4/)** - German KBV profiles (kbv.ita.for)
  - `generate.ts` - Fetches KBV packages with `ignorePackageIndex: true` for corrupt package indices
  - `profile-patient.test.ts` - Regression test for `meta` merge in profiles with required `meta` (#137)

- **[on-the-fly/ccda/](on-the-fly/ccda/)** - C-CDA on FHIR type generation (HL7 CDA logical models)
  - `generate.ts` - Builds a `CanonicalManager` with `preprocessPackage` fixes and `promoteLogical` for CDA resources
  - `demo-cda.test.ts` / `demo-ccda.test.ts` - CDA ↔ FHIR R4 mapping demos

- **[on-the-fly/r4-r5-r6-encounter-converter/](on-the-fly/r4-r5-r6-encounter-converter/)** - One `Encounter` tree per FHIR release (R4 / R5 / R6) from a single builder, converted R4 → R5 → R6 with the releases imported as `R4.`, `R5.`, `R6.`
  - `generate.ts` - Three releases loaded together, each tree-shaken to `Encounter`, plus the terminology wiring that keeps their bindings apart
  - `converter.ts` - `encounterR4ToR5` (a representative subset, the rest throws "not implemented") with an exhaustive status table, and `encounterR5ToR6`, which the compiler accepts as is
  - `extension.ts` - Converts extension values whose datatype R5 changed, typed so that unchanged R4 datatypes then assign to R5 without casts
  - `encounter-conversion.test.ts` - Converts an Encounter R4 → R5 → R6, plus `@ts-expect-error` demos of the R4 shapes R5 rejects
  - `extension-conversion.test.ts` - A `SampledData` extension converted on the way to R5, plus `@ts-expect-error` demos of what converting extensions does and does not fix
  - `generated-output.test.ts` - Snapshots the `status` and `class` bindings per release, since the generated tree is gitignored

- **[on-the-fly/python-r4-r5-r6-encounter-converter/](on-the-fly/python-r4-r5-r6-encounter-converter/)** - The same R4 → R5 → R6 `Encounter` conversion on Pydantic models, checked by strict mypy and at runtime by Pydantic
  - `generate.ts` - The same three releases, generated as one Python package per release
  - `converter.py` - `encounter_r4_to_r5` with an exhaustive status `match`, and `encounter_r5_to_r6`, which revalidates the JSON as R6
  - `extension.py` - Moves a datatype to its R5 class, converting `SampledData` extension values; other changed values fail validation
  - `test_*.py` - The conversions, the R4 shapes R5 rejects (`type: ignore` + `pytest.raises`), and the bindings per release

- **[on-the-fly/csharp-r4-r5-r6-encounter-converter/](on-the-fly/csharp-r4-r5-r6-encounter-converter/)** - The same R4 → R5 → R6 `Encounter` conversion on C# classes, one namespace per release
  - `generate.ts` - The same three releases, generated as one C# namespace per release
  - `Converter.cs` - `EncounterR4ToR5` with an exhaustive status `switch`, and `EncounterR5ToR6`, which rereads the JSON as R6
  - `Releases.cs` - Moves a value to its R5 class through strict JSON, converting `SampledData` extension values; other changed values fail to read
  - `*Tests.cs` - The conversions, the R4 shapes R5 rejects, and the bindings per release (NUnit)

## Running Examples

Each example contains a `generate.ts` script that can be run with:

```bash
# Using Bun
bun run examples/typescript-r4-us-core/generate.ts

# Using Node with tsx
npx tsx examples/typescript-r4-us-core/generate.ts

# Using ts-node
npx ts-node examples/typescript-r4-us-core/generate.ts
```

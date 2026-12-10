# R4 → R5 → R6 Encounter converter

Generates the `Encounter` type tree for three FHIR releases side by side and converts a resource up the chain: R4 → R5 → R6. R5 reshaped `Encounter`; R6 kept that shape.

```bash
make test-on-the-fly-r4-r5-r6-encounter-converter
```

## Layout

`generate.ts` is a **single** `APIBuilder` that loads all three releases and tree-shakes `Encounter` out of each:

| Package                          | Output                        | Imported as |
| -------------------------------- | ----------------------------- | ----------- |
| `hl7.fhir.r4.core@4.0.1`         | `fhir-types/hl7-fhir-r4-core` | `R4`        |
| `hl7.fhir.r5.core@5.0.0`         | `fhir-types/hl7-fhir-r5-core` | `R5`        |
| `hl7.fhir.r6.core@6.0.0-ballot2` | `fhir-types/hl7-fhir-r6-core` | `R6`        |

The identical type names (`Encounter`, `Period`, `Coding`, …) do not collide, because the writer emits one directory per package, each with an `index.ts` that re-exports its types. Import each release under a name and qualify:

```ts
import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";
import type * as R6 from "./fhir-types/hl7-fhir-r6-core";

export const encounterR4ToR5 = (src: R4.Encounter): R5.Encounter => { … };
export const encounterR5ToR6 = (src: R5.Encounter): R6.Encounter => src;
```

## What changes between the releases

### R4 → R5: the resource was reshaped

This is the direction of [One FHIR Store, Two Versions: Serving R4 and R6 with FML](https://www.health-samurai.io/articles/fhir-r4-r6-one-store-fml), which uses the same resource as its main example.

| R4 | R5 |
| --- | --- |
| `status`: `arrived`, `triaged`, `onleave`, `finished`, … | `status`: `in-progress`, `on-hold`, `completed`, …; patient-level states in `subjectStatus` |
| `class`: one `Coding` | `class`: `CodeableConcept[]` |
| `period` | `actualPeriod` |
| `hospitalization` | `admission`; its `dietPreference`, `specialArrangement`, `specialCourtesy` move to the Encounter |
| `participant.individual` | `participant.actor` |
| `reasonCode` + `reasonReference` | `reason[].value` (`CodeableReference[]`) |
| `serviceType`, `diagnosis.condition` | `CodeableReference[]` |
| `location.physicalType` | `location.form` |
| `statusHistory`, `classHistory`, `diagnosis.rank` | no element — R5 moved the histories to the `EncounterHistory` resource; the converter drops them |

The status map follows HL7's R4 → R5 ConceptMap and is typed `Record<R4.Encounter["status"], R5.Encounter["status"]>`, so it is exhaustive: a missing R4 code, or an R5 code that does not exist, fails to compile. `arrived` and `triaged` both become `in-progress`; what they said about the patient goes to `subjectStatus`.

### R5 → R6: one widened reference

The only change to `Encounter` is that `basedOn` accepts more targets (`ImmunizationRecommendation`, `NutritionOrder`, `RequestOrchestration`, `VisionPrescription`). An addition stays assignable, so `encounterR5ToR6` is the identity and the compiler accepts it.

### Why R4 → R5 needs `carry<T>()`

Even where the JSON is identical, an R4 datatype is not assignable to its R5 twin. `Extension` inlines every `value[x]` variant, and every element carries `extension?: Extension[]`, so the R5 datatype breaks reach *every* datatype through `Extension`:

```ts
// SampledData — a required field replaced by a different required field
- period: number                               →  interval?: number + intervalUnit: string
// Dosage — breaking in both directions
- maxDosePerPeriod?: Ratio                     →  Ratio[]
// Extension — the value[x] set grew; valueContributor is gone (Contributor was deleted in R5)
```

That is what `carry<T>()` in `converter.ts` exists for: it moves an unchanged R4 value into the R5 slot.

The incompatibility is not a codegen defect and must not be "fixed" in the generator: making R4 types assignable to R5 types would let a caller pass an R4 `SampledData` where an R5 one is required.

## Terminology across releases

R4 core bundles the HL7 terminology CodeSystems; R5 and R6 moved them out to `hl7.terminology` without declaring a dependency on it. Unless it is loaded, a binding to those codes expands to nothing. R5's `Encounter.class` is bound to the encounter-class codes, so without it the field degrades from a code union to a bare `CodeableConcept[]`:

```ts
// with hl7.terminology
"class"?: CodeableConcept<("IMP" | "AMB" | "OBSENC" | "EMER" | "VR" | "HH" | string)>[];
// without
"class"?: CodeableConcept[];
```

Loading it somewhere is not enough when several releases share one builder: CodeSystem resolution runs against the package that defines the ValueSet, so each release has to reach the terminology package through its *own* closure. The example adds that dependency at the loader:

```ts
patches: {
    packageJson: [
        inPackage("hl7.fhir.r5.core", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
        inPackage("hl7.fhir.r6.core", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
    ],
}
```

The loader installs and indexes a dependency that a patch adds, so no separate `.fromPackage("hl7.terminology", "6.0.2")` is needed.

Both releases share one terminology version because two versions of a package cannot be loaded together — the schema index is keyed by package name. `6.0.2` is what R6 ballot2 references; R5 references `5.1.0`. The 6.x line is preferable anyway: THO `5.1.0` declares a dependency on `hl7.fhir.r4.core`, which would drag R4 core into R5's and R6's closures for no benefit.

## What the tests show

- `generated-output.test.ts` — the generated tree is gitignored, so this snapshots what was emitted: every module by release, and the `status` and `class` lines of each `Encounter`. The `class` test fails if a release loses its terminology.
- `encounter-conversion.test.ts`
  - demo: migrate an Encounter R4 → R5 → R6
  - demo: type errors an R4 → R5 conversion has to resolve — `@ts-expect-error` on each R4-shaped value the R5 type rejects (an R4 datatype, dropped status codes, an incomplete status table, a single `class`, the renamed elements, `reasonCode`), with the fix on the next line; and R5 → R6, which compiles as is

The `@ts-expect-error` directives are real assertions: the Makefile target runs `tsc --project` over the generated code *and* the tests, so a directive that stops erroring fails the build.

The reverse direction is lossy (several classes into one `Coding`, `discharged`/`discontinued` with no R4 code); the article covers how to keep the leftovers in cross-version extensions. This example converts forward only.

## Tree-shake package keys

Tree-shake roots are keyed by package name, optionally version-qualified:

```ts
.typeSchema({
    treeShake: {
        "hl7.fhir.r4.core#4.0.1": { "http://hl7.org/fhir/StructureDefinition/Encounter": {} },
        "hl7.fhir.r5.core#5.0.0": { "http://hl7.org/fhir/StructureDefinition/Encounter": {} },
        "hl7.fhir.r6.core#6.0.0-ballot2": { "http://hl7.org/fhir/StructureDefinition/Encounter": {} },
    },
})
```

The version is an assertion, not a selector — it must match a loaded package. It earns its keep here, where all three releases provide the same canonical and each key has to say which one roots its shake. A root that does not resolve in the named package is an error, not a fallback to whichever package happens to contain the URL.

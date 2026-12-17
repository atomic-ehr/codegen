# R4 → R5 → R6 Encounter converter

Generates the `Encounter` type tree for three FHIR releases side by side and converts a resource up the chain: R4 → R5 → R6. R5 reshaped `Encounter`; R6 kept that shape.

The article [One FHIR Store, Two Versions: Serving R4 and R6 with FML](https://www.health-samurai.io/articles/fhir-r4-r6-one-store-fml) solves the same problem server-side, mapping `Encounter` with FHIR Mapping Language in both directions. This example does the forward direction in typed TypeScript, where the compiler checks the mapping.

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

All three releases define the same `Encounter` canonical, so each tree-shake key is version-qualified (`"hl7.fhir.r4.core#4.0.1"`) to say which release it roots.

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

| R4 | R5 |
| --- | --- |
| `status`: `arrived`, `triaged`, `onleave`, `finished`, … | `status`: `in-progress`, `on-hold`, `completed`, …; patient-level states in `subjectStatus` |
| `class`: one `Coding` | `class`: `CodeableConcept[]` |
| `period` | `actualPeriod` |
| `participant.individual` | `participant.actor` |
| `reasonCode` + `reasonReference` | `reason[].value` (`CodeableReference[]`) |
| an `extension` anywhere in the resource holding `valueSampledData`, `valueDosage`, `valueContributor` or `valueRelatedArtifact` | those datatypes changed or were deleted ([below](#extensions)) |
| `hospitalization` | `admission`; its `dietPreference`, `specialArrangement`, `specialCourtesy` move to the Encounter |
| `serviceType`, `diagnosis.condition` | `CodeableReference[]` |
| `location.physicalType` | `location.form` |
| `statusHistory`, `classHistory`, `diagnosis.rank` | no element — R5 moved the histories to the `EncounterHistory` resource |

`encounterR4ToR5` implements the first six rows (status, class, period, participant, reason, and extensions holding `SampledData`), enough to show each kind of change. The rest throw "not implemented" rather than being dropped silently.

The converter explicitly accepts only `resourceType`, `id`, `status`, `class`, `subject`, `period`, `participant`, `reasonCode`, `reasonReference`, and `extension`. Any other populated top-level field throws "not implemented", including `contained`; each contained resource needs its own conversion.

The two status unions differ, so an R4 status cannot be copied over:

```ts
// @ts-expect-error The R4 status union is not the R5 one ("arrived", "finished", … are not R5 codes).
const copied: R5.Encounter["status"] = r4.status;
```

The status map follows HL7's R4 → R5 ConceptMap and is typed `Record<R4.Encounter["status"], R5.Encounter["status"]>`, so it is exhaustive: a missing R4 code, or an R5 code that does not exist, fails to compile. `arrived` and `triaged` both become `in-progress`; what they said about the patient goes to `subjectStatus`:

```diff
 {
   "resourceType": "Encounter",
-  "status": "arrived",
+  "status": "in-progress",
+  "subjectStatus": {
+    "coding": [{
+      "system": "http://terminology.hl7.org/CodeSystem/encounter-subject-status",
+      "code": "arrived"
+    }]
+  }
 }
```

### R5 → R6: one widened reference

The only change to `Encounter` is that `basedOn` accepts more targets (`ImmunizationRecommendation`, `NutritionOrder`, `RequestOrchestration`, `VisionPrescription`). An addition stays assignable, so `encounterR5ToR6` is the identity and the compiler accepts it.

### Extensions

Every element carries `extension?: Extension[]`, and `Extension` inlines every `value[x]` type. R5 changed some of those types (`SampledData`, `Dosage`, `RelatedArtifact`; `Contributor` was deleted), so no R4 datatype is assignable to its R5 counterpart, not even `Period`. The compiler is right: an unchanged `Period` can carry a changed `SampledData` in an extension, so moving R4 `period` to R5 `actualPeriod` has to change it:

```diff
 {
   "start": "2026-03-01T09:00:00Z",
   "extension": [{
     "url": "…/monitoring-trace",
     "valueSampledData": {
       "origin": { "value": 0 },
-      "period": 10,
+      "interval": 10,
+      "intervalUnit": "ms",
       "dimensions": 1
     }
   }]
 }
```

The converter passes every R4 value through `withR5Extensions` (`extension.ts`) as it moves into R5:

```ts
actualPeriod: src.period ? withR5Extensions(src.period) : undefined,
```

It converts extension values at any depth, including primitive extensions such as `_start`. Its result type, `WithR5Extensions<T>`, retypes every extension slot as `R5.Extension[]`, so the converted `Period` is an `R5.Period` without a cast. A missing call fails to compile, and so does passing a datatype that itself changed. Only `SampledData` is converted; `Dosage`, `Contributor` and `RelatedArtifact` throw "not implemented". The handlers are listed by hand because assignability can't detect a removed field such as `RelatedArtifact.url`.

## Terminology across releases

R4 core bundles the HL7 terminology CodeSystems; R5 and R6 moved them out to `hl7.terminology` without declaring a dependency on it. Without it, R5's `Encounter.class` degrades from a code union to a bare `CodeableConcept[]` (see the `class` test in `generated-output.test.ts`). Each release has to reach the package through its own closure, so `generate.ts` adds the dependency at the loader, which also installs it:

```ts
patches: {
    packageJson: [
        inPackage("hl7.fhir.r5.core#5.0.0", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
        inPackage("hl7.fhir.r6.core#6.0.0-ballot2", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
    ],
}
```

## Tests

The `@ts-expect-error` directives in the tests are real assertions: the Makefile target runs `tsc --project` over the generated code *and* the tests, so a directive that stops erroring fails the build.

The reverse direction is lossy (several classes into one `Coding`, `discharged`/`discontinued` with no R4 code); the FML article above covers how to keep the leftovers in cross-version extensions. This example converts forward only.

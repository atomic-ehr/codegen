# R4 → R5 → R6 Encounter converter (C#)

The C# port of [r4-r5-r6-encounter-converter](../r4-r5-r6-encounter-converter/): generates the `Encounter` classes for three FHIR releases side by side and converts a resource up the chain, R4 → R5 → R6. That README covers what changed between the releases and the terminology patch in `generate.ts`; this one covers what is different in C#.

```bash
make test-on-the-fly-csharp-r4-r5-r6-encounter-converter
```

The target needs the .NET 8 SDK.

## Layout

`generate.ts` is a single `APIBuilder` that writes one namespace per release, under `fhir-types/`. Alias each and qualify:

```csharp
using R4 = FhirTypes.Hl7FhirR4Core;
using R5 = FhirTypes.Hl7FhirR5Core;
using R6 = FhirTypes.Hl7FhirR6Core;

public static R5.Encounter EncounterR4ToR5(R4.Encounter src) { … }
public static R6.Encounter EncounterR5ToR6(R5.Encounter src) { … }
```

The generated `Usings.cs` imports all three namespaces globally, so an unqualified `Encounter` is ambiguous and fails to compile instead of picking a release. The REST client (`Client.cs`) is written against a single release's `Resource`, so the generator leaves it out when several releases are generated; `Helper.cs` and the one `ResourceDictionary` cover all three.

## Differences from the TypeScript version

### Releases are separate classes

TypeScript compares types by shape, so an R5 `Encounter` is an R6 one and `encounterR5ToR6` is the identity. C# compares classes: an R4 `Period` is not an R5 `Period`, even where the JSON is identical, and `r5.ActualPeriod = r4.Period` does not compile. Every value that crosses a release is written as FHIR JSON and read as the target class (`Releases.cs`):

```csharp
ActualPeriod = src.Period is null ? null : Releases.ToR5<R5.Period>(src.Period),
```

The same goes for R5 → R6, where the JSON carries over unchanged:

```csharp
public static R6.Encounter EncounterR5ToR6(R5.Encounter src) => Releases.As<R6.Encounter>(src);
```

### Strict reading replaces the "not implemented" handlers

`Releases` reads with `UnmappedMemberHandling.Disallow`, and the generated enums reject codes they do not define, so `ToR5` only needs the conversion it implements, `SampledData`. An extension value holding another change R5 made fails to read, and `JsonException.Path` names the element:

```
$.extension[0].valueDosage.maxDosePerPeriod
$.extension[0].valueRelatedArtifact.url
$.extension[0].valueContributor
```

Values R5 did not affect, such as a `Dosage` with only `text`, go through. Top-level elements outside the supported subset still throw `NotImplementedException`.

### The status table is a `switch`

`StatusR4ToR5` switches over the generated R4 enum, and the project turns CS8509 into an error, so a missing R4 code fails to compile. An R5 code that does not exist is a missing enum member, which fails to compile too.

## What the C# output does not cover

- **Contained resources**: `Contained` is typed `Resource[]`, and `System.Text.Json` writes only the fields of the declared type. The converter rejects `contained` as not implemented, and R5 → R6 does not demonstrate it.
- **Primitive extensions** (`_start`): the C# generator does not emit them, so the `Period._start` case from the other versions has no counterpart.
- **`resourceType`**: the classes have no such property, so the JSON this example compares leaves it out.

## Tests

`EncounterConversionTests.cs` converts an Encounter R4 → R5 → R6 and reads R4-shaped JSON as R5 to show what the reader rejects. Assigning an R4 value to an R5 property is a compile error, so those cases cannot be written as tests that compile. `ExtensionConversionTests.cs` covers `SampledData` and the changes left out; `GeneratedOutputTests.cs` records the bindings and types per release, since the generated tree is gitignored.

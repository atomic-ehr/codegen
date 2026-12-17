# R4 → R5 → R6 Encounter converter (Python)

The Python port of [r4-r5-r6-encounter-converter](../r4-r5-r6-encounter-converter/): generates the `Encounter` models for three FHIR releases side by side and converts a resource up the chain, R4 → R5 → R6. That README covers what changed between the releases and the terminology patch in `generate.ts`; this one covers what is different in Python.

```bash
make test-on-the-fly-python-r4-r5-r6-encounter-converter
```

The target uses `python3.13`; pass `PYTHON=python3.12` to use another interpreter.

## Layout

`generate.ts` is a single `APIBuilder` that writes one Python package per release. Import each under a name and qualify:

```python
from fhir_types import hl7_fhir_r4_core as R4
from fhir_types import hl7_fhir_r5_core as R5
from fhir_types import hl7_fhir_r6_core as R6

def encounter_r4_to_r5(src: R4.Encounter) -> R5.Encounter: ...
def encounter_r5_to_r6(src: R5.Encounter) -> R6.Encounter: ...
```

The root `fhir_types` package re-exports only names that a single release defines, so `from fhir_types import Encounter` fails here instead of picking a release.

## Differences from the TypeScript version

### Releases are separate classes

TypeScript compares types by shape, so an R5 `Encounter` is an R6 one and `encounterR5ToR6` is the identity. Python compares classes: an R4 `Period` is not an R5 `Period` for mypy or for Pydantic, even where the JSON is identical. Every value that crosses a release is dumped to FHIR JSON and validated as the target class:

```python
actualPeriod=to_r5(src.period, R5.Period) if src.period else None
```

The same goes for R5 → R6, where the JSON carries over unchanged:

```python
return R6.Encounter.model_validate(dump(src))
```

`dump` passes `serialize_as_any=True`; without it Pydantic writes a contained resource with the fields of `Resource` only and drops the rest.

### Validation replaces the "not implemented" handlers

The models forbid unknown fields, so `to_r5` (`extension.py`) only needs the conversion it implements, `SampledData`. An extension value holding another change R5 made fails validation, and the error names the field:

```
extension.0.valueDosage.maxDosePerPeriod   Input should be a valid list
extension.0.valueRelatedArtifact.url       Extra inputs are not permitted
extension.0.valueContributor               Extra inputs are not permitted
```

Values R5 did not affect, such as a `Dosage` with only `text`, go through. The TypeScript version rejects every `Dosage`. Top-level elements outside the supported subset still raise `NotImplementedError`.

### The status table is a `match`

`encounter_status_r4_to_r5` matches on a `Literal`, and mypy checks that it is exhaustive: a missing R4 code is a "Missing return statement", and an R5 code that does not exist is an incompatible return value.

### mypy needs `init_typed`

By default the Pydantic mypy plugin types constructor arguments as `Any`, so `R5.Encounter(actualPeriod=r4.period)` type-checks and fails only at runtime. `mypy.ini` turns the check on:

```ini
[pydantic-mypy]
init_typed = True
init_forbid_extra = True
```

## Tests

In `test_encounter_conversion.py`, each `# type: ignore[...]` marks R4-shaped data that mypy rejects, inside a `pytest.raises` that shows Pydantic rejecting it too. Strict mypy reports unused ignores, so one that stops being an error fails the build.

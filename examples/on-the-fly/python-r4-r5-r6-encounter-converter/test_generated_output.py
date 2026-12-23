import importlib
from types import ModuleType
from typing import Any, get_args

import pytest

import fhir_types
from fhir_types import hl7_fhir_r4_core as R4
from fhir_types import hl7_fhir_r5_core as R5
from fhir_types import hl7_fhir_r6_core as R6

# The generated tree is gitignored, so these tests record what differs by release.


def literals(annotation: Any) -> list[str]:
    """Every `Literal` value inside an annotation, parametrized models included."""
    metadata = getattr(annotation, "__pydantic_generic_metadata__", None)
    args = metadata["args"] if metadata and metadata["args"] else get_args(annotation)
    return [value for arg in args for value in ([arg] if isinstance(arg, str) else literals(arg))]


def test_the_status_binding_by_release() -> None:
    r5_statuses = [
        "planned",
        "in-progress",
        "on-hold",
        "discharged",
        "completed",
        "cancelled",
        "discontinued",
        "entered-in-error",
        "unknown",
    ]
    assert literals(R4.Encounter.model_fields["status"].annotation) == [
        "planned",
        "arrived",
        "triaged",
        "in-progress",
        "onleave",
        "finished",
        "cancelled",
        "entered-in-error",
        "unknown",
    ]
    assert literals(R5.Encounter.model_fields["status"].annotation) == r5_statuses
    assert literals(R6.Encounter.model_fields["status"].annotation) == r5_statuses


def test_the_class_binding_by_release() -> None:
    # R5 bound class to the encounter-class codes, which live in hl7.terminology (see generate.ts).
    codes = ["IMP", "AMB", "OBSENC", "EMER", "VR", "HH"]
    assert R4.Encounter.model_fields["class_"].annotation is R4.Coding
    assert literals(R5.Encounter.model_fields["class_"].annotation) == codes
    assert literals(R6.Encounter.model_fields["class_"].annotation) == codes


@pytest.mark.parametrize("release", [R4, R5, R6])
def test_every_model_is_built_from_its_own_release(release: ModuleType) -> None:
    for name in release.__all__:
        assert getattr(release, name).__pydantic_complete__, name
    base = importlib.import_module(f"{release.__name__}.base")
    assert get_args(get_args(release.Encounter.model_fields["extension"].annotation)[0]) == (base.Extension,)


def test_the_root_package_does_not_pick_a_release() -> None:
    assert not hasattr(fhir_types, "Encounter")

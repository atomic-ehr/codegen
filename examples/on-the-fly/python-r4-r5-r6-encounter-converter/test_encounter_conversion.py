import pytest
from pydantic import ValidationError

from converter import (
    encounter_r4_to_r5,
    encounter_r4_to_r6,
    encounter_r5_to_r6,
    encounter_status_r4_to_r5,
)
from extension import dump, to_r5
from fhir_types import hl7_fhir_r4_core as R4
from fhir_types import hl7_fhir_r5_core as R5
from fhir_types import hl7_fhir_r6_core as R6

ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode"


def make_r4() -> R4.Encounter:
    return R4.Encounter(
        id="enc-1",
        status="finished",
        class_=R4.Coding(system=ACT_CODE, code="AMB"),
        subject=R4.Reference(reference="Patient/pt-1"),
        participant=[R4.EncounterParticipant(individual=R4.Reference(reference="Practitioner/dr-smith"))],
        period=R4.Period(start="2026-03-01T09:00:00Z", end="2026-03-01T09:30:00Z"),
        reasonCode=[R4.CodeableConcept(text="Follow-up")],
        reasonReference=[R4.Reference(reference="Condition/cond-1")],
    )


# demo: migrating an Encounter across FHIR releases


def test_r4_to_r5_maps_the_status_wraps_the_class_and_moves_renamed_elements() -> None:
    r5 = encounter_r4_to_r5(make_r4())

    assert dump(r5) == {
        "resourceType": "Encounter",
        "id": "enc-1",
        "status": "completed",
        "class": [{"coding": [{"system": ACT_CODE, "code": "AMB"}]}],
        "subject": {"reference": "Patient/pt-1"},
        "participant": [{"actor": {"reference": "Practitioner/dr-smith"}}],
        "actualPeriod": {"start": "2026-03-01T09:00:00Z", "end": "2026-03-01T09:30:00Z"},
        "reason": [{"value": [{"concept": {"text": "Follow-up"}}, {"reference": {"reference": "Condition/cond-1"}}]}],
    }


def test_elements_the_example_leaves_out_fail_loudly_instead_of_being_dropped() -> None:
    admitted = make_r4().model_copy(update={"hospitalization": R4.EncounterHospitalization()})
    with pytest.raises(NotImplementedError, match="hospitalization not implemented"):
        encounter_r4_to_r5(admitted)

    identified = make_r4().model_copy(update={"identifier": [R4.Identifier(value="visit-1")]})
    with pytest.raises(NotImplementedError, match="identifier not implemented"):
        encounter_r4_to_r5(identified)


def test_contained_resources_fail_loudly_instead_of_retaining_their_r4_shape() -> None:
    with_contained = make_r4().model_copy(update={"contained": [make_r4()]})
    with pytest.raises(NotImplementedError, match="contained not implemented"):
        encounter_r4_to_r5(with_contained)


def test_r5_to_r6_carries_the_resource_over_unchanged() -> None:
    r5 = encounter_r4_to_r5(make_r4())
    # A contained resource keeps the fields of its own class, not just those of Resource.
    r5.contained = [encounter_r4_to_r5(make_r4())]
    r6 = encounter_r5_to_r6(r5)

    assert isinstance(r6, R6.Encounter)
    assert r6.contained is not None and isinstance(r6.contained[0], R6.Encounter)
    assert dump(r6) == dump(r5)
    assert dump(encounter_r4_to_r6(make_r4())) == dump(encounter_r4_to_r5(make_r4()))


def test_r5_has_no_arrived_the_patients_arrival_goes_to_subject_status() -> None:
    r5 = encounter_r4_to_r5(make_r4().model_copy(update={"status": "arrived"}))

    assert r5.status == "in-progress"
    assert r5.subjectStatus is not None and r5.subjectStatus.coding is not None
    assert r5.subjectStatus.coding[0].code == "arrived"


# demo: errors an R4 -> R5 Encounter conversion has to resolve
#
# Each `type: ignore` marks R4-shaped data that mypy rejects, and `pytest.raises` shows pydantic rejecting
# it too. Strict mypy reports an unused ignore, so one that stops being an error fails the build.


def test_an_r4_status_cannot_be_copied_over() -> None:
    r4 = make_r4()
    with pytest.raises(ValidationError, match="status"):
        R5.Encounter(status=r4.status)  # type: ignore[arg-type]

    assert R5.Encounter(status=encounter_status_r4_to_r5(r4.status)).status == "completed"


def test_an_r4_datatype_is_not_an_r5_one() -> None:
    period = R4.Period(start="2026-03-01T09:00:00Z")
    with pytest.raises(ValidationError, match="actualPeriod"):
        R5.Encounter(status="completed", actualPeriod=period)  # type: ignore[arg-type]

    converted = R5.Encounter(status="completed", actualPeriod=to_r5(period, R5.Period))
    assert converted.actualPeriod == R5.Period(start="2026-03-01T09:00:00Z")


def test_reshaped_and_renamed_elements() -> None:
    # `class` went from one Coding to a list of CodeableConcept.
    with pytest.raises(ValidationError, match="class"):
        R5.Encounter(status="completed", class_=R5.Coding(code="AMB"))  # type: ignore[arg-type]
    # `period` is `actualPeriod` in R5.
    with pytest.raises(ValidationError, match="period"):
        R5.Encounter(status="completed", period=R5.Period())  # type: ignore[call-arg]
    # `hospitalization` is `admission` in R5.
    with pytest.raises(ValidationError, match="hospitalization"):
        R5.Encounter(status="completed", hospitalization=R5.EncounterAdmission())  # type: ignore[call-arg]
    # `participant.individual` is `participant.actor` in R5.
    with pytest.raises(ValidationError, match="individual"):
        R5.EncounterParticipant(individual=R5.Reference())  # type: ignore[call-arg]
    # `reasonCode` and `reasonReference` merged into `reason[].value`.
    with pytest.raises(ValidationError, match="reasonCode"):
        R5.Encounter(status="completed", reasonCode=[R5.CodeableConcept()])  # type: ignore[call-arg]

    R5.Encounter(
        status="completed",
        class_=[R5.CodeableConcept(coding=[R5.Coding(code="AMB")])],
        actualPeriod=R5.Period(start="2026-03-01T09:00:00Z"),
        admission=R5.EncounterAdmission(),
        participant=[R5.EncounterParticipant(actor=R5.Reference(reference="Practitioner/dr-smith"))],
        reason=[R5.EncounterReason(value=[R5.CodeableReference(concept=R5.CodeableConcept(text="Follow-up"))])],
    )

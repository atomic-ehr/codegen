from typing import Literal

from extension import dump, to_r5
from fhir_types import hl7_fhir_r4_core as R4
from fhir_types import hl7_fhir_r5_core as R5
from fhir_types import hl7_fhir_r6_core as R6

R4Status = Literal[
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
R5Status = Literal[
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


def encounter_status_r4_to_r5(status: R4Status) -> R5Status:
    """R4 -> R5 Encounter status, after HL7's R4 -> R5 ConceptMap.

    mypy checks that the match is exhaustive: a missing R4 code is a missing return, and an R5 code that
    does not exist is an incompatible one.
    """
    match status:
        case "planned":
            return "planned"
        case "arrived" | "triaged" | "in-progress":
            return "in-progress"
        case "onleave":
            return "on-hold"
        case "finished":
            return "completed"
        case "cancelled":
            return "cancelled"
        case "entered-in-error":
            return "entered-in-error"
        case "unknown":
            return "unknown"


SUPPORTED_ELEMENTS = {
    "resourceType",
    "id",
    "status",
    "class",
    "subject",
    "period",
    "participant",
    "reasonCode",
    "reasonReference",
    "extension",
}


def _participant_r4_to_r5(src: R4.EncounterParticipant) -> R5.EncounterParticipant:
    # `individual` became `actor`; everything else carries over.
    rest = to_r5(src.model_copy(update={"individual": None}), R5.EncounterParticipant)
    if src.individual:
        rest.actor = to_r5(src.individual, R5.Reference)
    return rest


def encounter_r4_to_r5(src: R4.Encounter) -> R5.Encounter:
    """R4 -> R5 Encounter: the status table, class into a list, two renames and the reason merge."""
    for element in dump(src):
        if element not in SUPPORTED_ELEMENTS:
            raise NotImplementedError(f"R4 -> R5 Encounter: {element} not implemented")

    # R4 input:
    #   reasonCode: [{ text: "Follow-up visit" }]
    #   reasonReference: [{ reference: "Condition/cond-1" }]
    # R5 reasons (used below as reason: [{ value: reasons }]):
    #   [{ concept: { text: "Follow-up visit" } }, { reference: { reference: "Condition/cond-1" } }]
    reasons = [
        *(R5.CodeableReference(concept=to_r5(concept, R5.CodeableConcept)) for concept in src.reasonCode or []),
        *(R5.CodeableReference(reference=to_r5(ref, R5.Reference)) for ref in src.reasonReference or []),
    ]

    # "arrived" and "triaged" describe the patient; R5 keeps them in subjectStatus.
    subject_status = None
    if src.status in ("arrived", "triaged"):
        system = "http://terminology.hl7.org/CodeSystem/encounter-subject-status"
        subject_status = R5.CodeableConcept(coding=[R5.Coding(system=system, code=src.status)])

    return R5.Encounter(
        id=src.id,
        extension=to_r5(R4.Element(extension=src.extension), R5.Element).extension if src.extension else None,
        status=encounter_status_r4_to_r5(src.status),
        subjectStatus=subject_status,
        class_=[R5.CodeableConcept(coding=[to_r5(src.class_, R5.Coding)])],
        subject=to_r5(src.subject, R5.Reference) if src.subject else None,
        actualPeriod=to_r5(src.period, R5.Period) if src.period else None,
        participant=[_participant_r4_to_r5(p) for p in src.participant] if src.participant else None,
        reason=[R5.EncounterReason(value=reasons)] if reasons else None,
    )


def encounter_r5_to_r6(src: R5.Encounter) -> R6.Encounter:
    """R5 -> R6: Encounter only widened the targets `basedOn` may reference, so the JSON carries over as is."""
    return R6.Encounter.model_validate(dump(src))


def encounter_r4_to_r6(src: R4.Encounter) -> R6.Encounter:
    return encounter_r5_to_r6(encounter_r4_to_r5(src))

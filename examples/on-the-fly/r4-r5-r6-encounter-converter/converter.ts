import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";
import type * as R6 from "./fhir-types/hl7-fhir-r6-core";

// R4 and R5+ datatypes are wire-identical here, but not assignable: `Extension` inlines every
// `value[x]`, so the R5 datatype breaks reach every type through it (see the demo in encounter-conversion.test.ts).
const carry = <T>(value: unknown): T => value as T;

// R4 → R5 Encounter status, after HL7's R4 → R5 ConceptMap. The `Record` type makes the table
// exhaustive: a missing R4 code, or an R5 code that does not exist, fails to compile.
export const encounterStatusR4ToR5: Record<R4.Encounter["status"], R5.Encounter["status"]> = {
    planned: "planned",
    arrived: "in-progress",
    triaged: "in-progress",
    "in-progress": "in-progress",
    onleave: "on-hold",
    finished: "completed",
    cancelled: "cancelled",
    "entered-in-error": "entered-in-error",
    unknown: "unknown",
};

// "arrived" and "triaged" describe the patient rather than the encounter; R5 keeps them in subjectStatus.
const SUBJECT_STATUS = "http://terminology.hl7.org/CodeSystem/encounter-subject-status";

// R4 → R5 Encounter. R5 reshaped the resource:
// - class: one Coding → a list of CodeableConcept
// - period → actualPeriod, hospitalization → admission, participant.individual → participant.actor
// - hospitalization.{dietPreference, specialArrangement, specialCourtesy} move to the Encounter
// - reasonCode + reasonReference → reason[].value (CodeableReference); serviceType and
//   diagnosis.condition become CodeableReference lists; location.physicalType → location.form
// - statusHistory, classHistory and diagnosis.rank have no R5 element (R5 moved the histories to
//   the EncounterHistory resource) and are dropped
export const encounterR4ToR5 = (src: R4.Encounter): R5.Encounter => {
    const {
        status,
        class: encounterClass,
        statusHistory: _statusHistory,
        classHistory: _classHistory,
        period,
        hospitalization,
        participant,
        location,
        reasonCode,
        reasonReference,
        serviceType,
        diagnosis,
        ...unchanged
    } = src;
    const { dietPreference, specialArrangement, specialCourtesy, ...admission } = hospitalization ?? {};
    const reasons: R5.CodeableReference[] = [
        ...(reasonCode ?? []).map((concept) => ({ concept: carry<R5.CodeableConcept>(concept) })),
        ...(reasonReference ?? []).map((reference) => ({ reference: carry<R5.Reference>(reference) })),
    ];

    return {
        ...carry<R5.Encounter>(unchanged),
        status: encounterStatusR4ToR5[status],
        ...((status === "arrived" || status === "triaged") && {
            subjectStatus: { coding: [{ system: SUBJECT_STATUS, code: status }] },
        }),
        class: [{ coding: [carry<R5.Coding>(encounterClass)] }],
        ...(period && { actualPeriod: carry<R5.Period>(period) }),
        ...(hospitalization && { admission: carry<R5.EncounterAdmission>(admission) }),
        ...(dietPreference && { dietPreference: carry<R5.CodeableConcept[]>(dietPreference) }),
        ...(specialArrangement && { specialArrangement: carry<R5.CodeableConcept[]>(specialArrangement) }),
        ...(specialCourtesy && { specialCourtesy: carry<R5.CodeableConcept[]>(specialCourtesy) }),
        ...(participant && {
            participant: participant.map(({ individual, ...rest }) => ({
                ...carry<R5.EncounterParticipant>(rest),
                ...(individual && { actor: carry<R5.EncounterParticipant["actor"]>(individual) }),
            })),
        }),
        ...(location && {
            location: location.map(({ physicalType, ...rest }) => ({
                ...carry<R5.EncounterLocation>(rest),
                ...(physicalType && { form: carry<R5.CodeableConcept>(physicalType) }),
            })),
        }),
        ...(reasons.length > 0 && { reason: [{ value: reasons }] }),
        ...(serviceType && { serviceType: [{ concept: carry<R5.CodeableConcept>(serviceType) }] }),
        ...(diagnosis && {
            diagnosis: diagnosis.map(({ condition, use, rank: _rank, ...rest }) => ({
                ...carry<R5.EncounterDiagnosis>(rest),
                condition: [{ reference: carry<R5.Reference>(condition) }],
                ...(use && { use: [carry<R5.CodeableConcept>(use)] }),
            })),
        }),
    };
};

// R5 → R6: Encounter only widened the targets `basedOn` may reference, so every R5 Encounter is
// an R6 one and the compiler accepts it as is.
export const encounterR5ToR6 = (src: R5.Encounter): R6.Encounter => src;

export const encounterR4ToR6 = (src: R4.Encounter): R6.Encounter => encounterR5ToR6(encounterR4ToR5(src));

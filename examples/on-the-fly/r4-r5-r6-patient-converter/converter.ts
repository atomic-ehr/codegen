import type { Encounter as EncounterR4 } from "./fhir-types/hl7-fhir-r4-core/Encounter";
import type { Patient as PatientR4 } from "./fhir-types/hl7-fhir-r4-core/Patient";
import type { Patient as PatientR5 } from "./fhir-types/hl7-fhir-r5-core/Patient";
import type { CodeableConcept } from "./fhir-types/hl7-fhir-r6-core/CodeableConcept";
import type { CodeableReference } from "./fhir-types/hl7-fhir-r6-core/CodeableReference";
import type { Coding } from "./fhir-types/hl7-fhir-r6-core/Coding";
import type {
    EncounterAdmission as EncounterAdmissionR6,
    EncounterDiagnosis as EncounterDiagnosisR6,
    EncounterLocation as EncounterLocationR6,
    EncounterParticipant as EncounterParticipantR6,
    Encounter as EncounterR6,
} from "./fhir-types/hl7-fhir-r6-core/Encounter";
import type { PatientContact as PatientContactR6, Patient as PatientR6 } from "./fhir-types/hl7-fhir-r6-core/Patient";
import type { Period } from "./fhir-types/hl7-fhir-r6-core/Period";
import type { Reference } from "./fhir-types/hl7-fhir-r6-core/Reference";

// R4 and R5+ datatypes are wire-identical here, but not assignable: `Extension` inlines every
// `value[x]`, so the two R5 datatype breaks reach every type through it (see the demo in patient-conversion.test.ts).
const carry = <T>(value: unknown): T => value as T;

// R4 → R5: structurally unchanged, so a field-for-field carry.
export const patientR4ToR5 = (src: PatientR4): PatientR5 => ({
    ...carry<PatientR5>(src),
    resourceType: "Patient",
});

// R5 → R6: contact.relationship is superseded by contact.role.
export const patientR5ToR6 = (src: PatientR5): PatientR6 => ({
    ...src,
    contact: src.contact?.map(({ relationship, ...rest }): PatientContactR6 => ({ ...rest, role: relationship })),
});

// R4 → R6 Encounter status, after HL7's R4 → R5 ConceptMap. The `Record` type makes the table
// exhaustive: a missing R4 code, or an R6 code that does not exist, fails to compile.
export const encounterStatusR4ToR6: Record<EncounterR4["status"], EncounterR6["status"]> = {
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

// "arrived" and "triaged" describe the patient rather than the encounter; R6 keeps them in subjectStatus.
const SUBJECT_STATUS = "http://terminology.hl7.org/CodeSystem/encounter-subject-status";

// R4 → R6 Encounter. R5 reshaped the resource and R6 kept that shape:
// - class: one Coding → a list of CodeableConcept
// - period → actualPeriod, hospitalization → admission, participant.individual → participant.actor
// - hospitalization.{dietPreference, specialArrangement, specialCourtesy} move to the Encounter
// - reasonCode + reasonReference → reason[].value (CodeableReference); serviceType and
//   diagnosis.condition become CodeableReference lists; location.physicalType → location.form
// - statusHistory, classHistory and diagnosis.rank have no R6 element (R5 moved the histories to
//   the EncounterHistory resource) and are dropped
export const encounterR4ToR6 = (src: EncounterR4): EncounterR6 => {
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
    const reasons: CodeableReference[] = [
        ...(reasonCode ?? []).map((concept) => ({ concept: carry<CodeableConcept>(concept) })),
        ...(reasonReference ?? []).map((reference) => ({ reference: carry<Reference>(reference) })),
    ];

    return {
        ...carry<EncounterR6>(unchanged),
        status: encounterStatusR4ToR6[status],
        ...((status === "arrived" || status === "triaged") && {
            subjectStatus: { coding: [{ system: SUBJECT_STATUS, code: status }] },
        }),
        class: [{ coding: [carry<Coding>(encounterClass)] }],
        ...(period && { actualPeriod: carry<Period>(period) }),
        ...(hospitalization && { admission: carry<EncounterAdmissionR6>(admission) }),
        ...(dietPreference && { dietPreference: carry<CodeableConcept[]>(dietPreference) }),
        ...(specialArrangement && { specialArrangement: carry<CodeableConcept[]>(specialArrangement) }),
        ...(specialCourtesy && { specialCourtesy: carry<CodeableConcept[]>(specialCourtesy) }),
        ...(participant && {
            participant: participant.map(({ individual, ...rest }) => ({
                ...carry<EncounterParticipantR6>(rest),
                ...(individual && { actor: carry<EncounterParticipantR6["actor"]>(individual) }),
            })),
        }),
        ...(location && {
            location: location.map(({ physicalType, ...rest }) => ({
                ...carry<EncounterLocationR6>(rest),
                ...(physicalType && { form: carry<CodeableConcept>(physicalType) }),
            })),
        }),
        ...(reasons.length > 0 && { reason: [{ value: reasons }] }),
        ...(serviceType && { serviceType: [{ concept: carry<CodeableConcept>(serviceType) }] }),
        ...(diagnosis && {
            diagnosis: diagnosis.map(({ condition, use, rank: _rank, ...rest }) => ({
                ...carry<EncounterDiagnosisR6>(rest),
                condition: [{ reference: carry<Reference>(condition) }],
                ...(use && { use: [carry<CodeableConcept>(use)] }),
            })),
        }),
    };
};

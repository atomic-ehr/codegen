import type { Patient as PatientR4 } from "./fhir-types/hl7-fhir-r4-core/Patient";
import type { Patient as PatientR5 } from "./fhir-types/hl7-fhir-r5-core/Patient";
import type { PatientContact as PatientContactR6, Patient as PatientR6 } from "./fhir-types/hl7-fhir-r6-core/Patient";

// R4 and R5 datatypes are wire-identical here, but not assignable: `Extension` inlines every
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

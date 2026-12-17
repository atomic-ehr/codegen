import { withR5Extensions } from "./extension";
import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";
import type * as R6 from "./fhir-types/hl7-fhir-r6-core";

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

// R4 → R5 Encounter: the status table, class into a list, two renames and the reason merge.
export const encounterR4ToR5 = (src: R4.Encounter): R5.Encounter => {
    const supportedElements = [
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
    ];
    for (const [field, value] of Object.entries(src)) {
        if (value !== undefined && !supportedElements.includes(field)) {
            throw new Error(`R4 → R5 Encounter: ${field} not implemented`);
        }
    }

    // R4 input:
    //   reasonCode: [{ text: "Follow-up visit" }]
    //   reasonReference: [{ reference: "Condition/cond-1" }]
    // R5 reasons (used below as reason: [{ value: reasons }]):
    //   [{ concept: { text: "Follow-up visit" } }, { reference: { reference: "Condition/cond-1" } }]
    const reasons: R5.CodeableReference[] = [
        ...(src.reasonCode ?? []).map((concept) => ({ concept: withR5Extensions(concept) })),
        ...(src.reasonReference ?? []).map((reference) => ({ reference: withR5Extensions(reference) })),
    ];

    return {
        resourceType: "Encounter",
        id: src.id,
        subject: src.subject ? withR5Extensions(src.subject) : undefined,
        extension: src.extension ? withR5Extensions({ extension: src.extension }).extension : undefined,
        status: encounterStatusR4ToR5[src.status],
        // "arrived" and "triaged" describe the patient; R5 keeps them in subjectStatus.
        subjectStatus:
            src.status === "arrived" || src.status === "triaged"
                ? {
                      coding: [
                          {
                              system: "http://terminology.hl7.org/CodeSystem/encounter-subject-status",
                              code: src.status,
                          },
                      ],
                  }
                : undefined,
        class: [{ coding: [withR5Extensions(src.class)] }],
        actualPeriod: src.period ? withR5Extensions(src.period) : undefined,
        participant: src.participant
            ? src.participant.map(({ individual, ...rest }) => ({
                  ...withR5Extensions(rest),
                  actor: individual ? withR5Extensions(individual) : undefined,
              }))
            : undefined,
        reason: reasons.length > 0 ? [{ value: reasons }] : undefined,
    };
};

// R5 → R6: Encounter only widened the targets `basedOn` may reference, so every R5 Encounter is
// an R6 one and the compiler accepts it as is.
export const encounterR5ToR6 = (src: R5.Encounter): R6.Encounter => src;

export const encounterR4ToR6 = (src: R4.Encounter): R6.Encounter => encounterR5ToR6(encounterR4ToR5(src));

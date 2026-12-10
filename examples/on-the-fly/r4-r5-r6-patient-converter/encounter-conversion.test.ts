import { describe, expect, test } from "bun:test";
import { encounterR4ToR6 } from "./converter";
import type { Encounter as EncounterR4 } from "./fhir-types/hl7-fhir-r4-core/Encounter";
import type { Encounter as EncounterR6 } from "./fhir-types/hl7-fhir-r6-core/Encounter";

const ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";

describe("demo: converting an Encounter from R4 to R6", () => {
    const r4: EncounterR4 = {
        resourceType: "Encounter",
        id: "enc-1",
        status: "finished",
        class: { system: ACT_CODE, code: "AMB" },
        subject: { reference: "Patient/pt-1" },
        participant: [{ individual: { reference: "Practitioner/dr-smith" } }],
        period: { start: "2026-03-01T09:00:00Z", end: "2026-03-01T09:30:00Z" },
        reasonCode: [{ text: "Follow-up" }],
        reasonReference: [{ reference: "Condition/cond-1" }],
        diagnosis: [{ condition: { reference: "Condition/cond-1" }, rank: 1 }],
        hospitalization: {
            admitSource: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/admit-source", code: "gp" }] },
            dietPreference: [{ text: "Vegetarian" }],
        },
    };

    test("R4 → R6 maps the status, wraps the class and moves renamed elements", () => {
        const r6 = encounterR4ToR6(r4);

        expect(r6.status).toBe("completed");
        expect(r6.class?.[0]?.coding?.[0]?.code).toBe("AMB");
        expect(r6.actualPeriod?.start).toBe("2026-03-01T09:00:00Z");
        expect(r6.participant?.[0]?.actor?.reference).toBe("Practitioner/dr-smith");
        // dietPreference moved from hospitalization to the Encounter itself.
        expect(r6.dietPreference?.[0]?.text).toBe("Vegetarian");
        expect(r6.admission?.admitSource?.coding?.[0]?.code).toBe("gp");
        expect(r6).toMatchSnapshot();
    });

    test("R6 has no 'arrived': the encounter is in progress, the patient's arrival goes to subjectStatus", () => {
        const r6 = encounterR4ToR6({ ...r4, status: "arrived" });

        expect(r6.status).toBe("in-progress");
        expect(r6.subjectStatus?.coding?.[0]?.code).toBe("arrived");
    });
});

describe("demo: type errors an R4 → R6 Encounter conversion has to resolve", () => {
    // Each `@ts-expect-error` marks R4-shaped data the R6 type rejects; the line after it is the fix.

    test("R4 status codes that R6 dropped", () => {
        // @ts-expect-error R6 has no "finished"; it is "completed".
        const finished: EncounterR6["status"] = "finished";
        // @ts-expect-error R6 has no "onleave"; it is "on-hold".
        const onleave: EncounterR6["status"] = "onleave";

        const completed: EncounterR6["status"] = "completed";
        expect([finished, onleave, completed]).toBeDefined();
    });

    test("a status table that misses an R4 code does not compile", () => {
        // @ts-expect-error "arrived", "triaged", … are missing — see `encounterStatusR4ToR6` for the full table.
        const partial: Record<EncounterR4["status"], EncounterR6["status"]> = { planned: "planned" };
        expect(partial).toBeDefined();
    });

    test("class went from one Coding to a list of CodeableConcept", () => {
        // @ts-expect-error A single Coding is not a CodeableConcept[].
        const single: EncounterR6 = { resourceType: "Encounter", status: "completed", class: { code: "AMB" } };

        const list: EncounterR6 = {
            resourceType: "Encounter",
            status: "completed",
            class: [{ coding: [{ code: "AMB" }] }],
        };
        expect([single, list]).toBeDefined();
    });

    test("renamed elements", () => {
        const period = { start: "2026-03-01T09:00:00Z" };
        // @ts-expect-error `period` is `actualPeriod` in R6.
        const oldPeriod: EncounterR6 = { resourceType: "Encounter", status: "completed", period };
        // @ts-expect-error `hospitalization` is `admission` in R6.
        const oldAdmission: EncounterR6 = { resourceType: "Encounter", status: "completed", hospitalization: {} };
        const oldActor: EncounterR6 = {
            resourceType: "Encounter",
            status: "completed",
            // @ts-expect-error `participant.individual` is `participant.actor` in R6.
            participant: [{ individual: { reference: "Practitioner/dr-smith" } }],
        };

        const renamed: EncounterR6 = {
            resourceType: "Encounter",
            status: "completed",
            actualPeriod: period,
            admission: {},
            participant: [{ actor: { reference: "Practitioner/dr-smith" } }],
        };
        expect([oldPeriod, oldAdmission, oldActor, renamed]).toBeDefined();
    });

    test("reasonCode and reasonReference merged into reason[].value", () => {
        const old: EncounterR6 = {
            resourceType: "Encounter",
            status: "completed",
            // @ts-expect-error `reasonCode` no longer exists in R6.
            reasonCode: [{ text: "Follow-up" }],
        };

        const merged: EncounterR6 = {
            resourceType: "Encounter",
            status: "completed",
            reason: [{ value: [{ concept: { text: "Follow-up" } }, { reference: { reference: "Condition/cond-1" } }] }],
        };
        expect([old, merged]).toBeDefined();
    });
});

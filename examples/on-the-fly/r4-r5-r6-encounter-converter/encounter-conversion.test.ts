import { describe, expect, test } from "bun:test";
import { encounterR4ToR5, encounterR4ToR6, encounterR5ToR6, encounterStatusR4ToR5 } from "./converter";
import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";
import type * as R6 from "./fhir-types/hl7-fhir-r6-core";

const ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";

const r4: R4.Encounter = {
    resourceType: "Encounter",
    id: "enc-1",
    status: "finished",
    class: { system: ACT_CODE, code: "AMB" },
    subject: { reference: "Patient/pt-1" },
    participant: [{ individual: { reference: "Practitioner/dr-smith" } }],
    period: { start: "2026-03-01T09:00:00Z", end: "2026-03-01T09:30:00Z" },
    reasonCode: [{ text: "Follow-up" }],
    reasonReference: [{ reference: "Condition/cond-1" }],
};

describe("demo: migrating an Encounter across FHIR releases", () => {
    test("R4 → R5 maps the status, wraps the class and moves renamed elements", () => {
        const r5 = encounterR4ToR5(r4);

        expect(r5.status).toBe("completed");
        expect(r5.class?.[0]?.coding?.[0]?.code).toBe("AMB");
        expect(r5.actualPeriod?.start).toBe("2026-03-01T09:00:00Z");
        expect(r5.participant?.[0]?.actor?.reference).toBe("Practitioner/dr-smith");
        expect(r5).toMatchSnapshot();
    });

    test("elements the example leaves out fail loudly instead of being dropped", () => {
        expect(() => encounterR4ToR5({ ...r4, hospitalization: {} })).toThrow("hospitalization not implemented");
        expect(() => encounterR4ToR5({ ...r4, identifier: [{ value: "visit-1" }] })).toThrow(
            "identifier not implemented",
        );
    });

    test("contained resources fail loudly instead of retaining their R4 shape", () => {
        const child: R4.Encounter = { ...r4, id: "child" };
        const withContained: R4.Encounter = {
            ...r4,
            contained: [child],
            partOf: { reference: "#child" },
        };

        expect(() => encounterR4ToR5(withContained)).toThrow("contained not implemented");
    });

    test("R5 → R6 carries the resource over unchanged", () => {
        const r5 = encounterR4ToR5(r4);
        // No cast: R6 only widened the targets `basedOn` may reference, so an R5 Encounter is an R6 one.
        const r6: R6.Encounter = r5;

        expect(encounterR5ToR6(r5)).toEqual(r6);
        expect(encounterR4ToR6(r4)).toEqual(r5);
    });

    test("R5 has no 'arrived': the encounter is in progress, the patient's arrival goes to subjectStatus", () => {
        const r5 = encounterR4ToR5({ ...r4, status: "arrived" });

        expect(r5.status).toBe("in-progress");
        expect(r5.subjectStatus?.coding?.[0]?.code).toBe("arrived");
    });
});

describe("demo: type errors an R4 → R5 Encounter conversion has to resolve", () => {
    // Each `@ts-expect-error` marks R4-shaped data the R5 type rejects; the line after it is the fix.
    // `tsc --project` runs over this file, so a directive that stops erroring fails the build.

    test("an R4 status cannot be copied over: it goes through the status table", () => {
        // @ts-expect-error The R4 status union is not the R5 one ("arrived", "finished", … are not R5 codes).
        const copied: R5.Encounter["status"] = r4.status;

        const mapped: R5.Encounter["status"] = encounterStatusR4ToR5[r4.status];
        expect(copied).toBeDefined();
        expect(mapped).toBe("completed");
    });

    test("a status table that misses an R4 code does not compile", () => {
        // @ts-expect-error "arrived", "triaged", … are missing — see `encounterStatusR4ToR5` for the full table.
        const partial: Record<R4.Encounter["status"], R5.Encounter["status"]> = { planned: "planned" };
        expect(partial).toBeDefined();
    });

    test("reshaped and renamed elements", () => {
        const base = { resourceType: "Encounter", status: "completed" } as const;

        // @ts-expect-error `class` went from one Coding to a list of CodeableConcept.
        const single: R5.Encounter = { ...base, class: { code: "AMB" } };
        // @ts-expect-error `period` is `actualPeriod` in R5.
        const oldPeriod: R5.Encounter = { ...base, period: { start: "2026-03-01T09:00:00Z" } };
        // @ts-expect-error `hospitalization` is `admission` in R5.
        const oldAdmission: R5.Encounter = { ...base, hospitalization: {} };
        const individual = { reference: "Practitioner/dr-smith" };
        // @ts-expect-error `participant.individual` is `participant.actor` in R5.
        const oldActor: R5.Encounter = { ...base, participant: [{ individual }] };
        // @ts-expect-error `reasonCode` and `reasonReference` merged into `reason[].value`.
        const oldReason: R5.Encounter = { ...base, reasonCode: [{ text: "Follow-up" }] };

        const fixed: R5.Encounter = {
            ...base,
            class: [{ coding: [{ code: "AMB" }] }],
            actualPeriod: { start: "2026-03-01T09:00:00Z" },
            admission: {},
            participant: [{ actor: { reference: "Practitioner/dr-smith" } }],
            reason: [{ value: [{ concept: { text: "Follow-up" } }] }],
        };
        expect([single, oldPeriod, oldAdmission, oldActor, oldReason, fixed]).toBeDefined();
    });
});

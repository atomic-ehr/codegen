import { describe, expect, test } from "bun:test";
import { encounterR4ToR5, encounterR4ToR6, encounterR5ToR6 } from "./converter";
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
    diagnosis: [{ condition: { reference: "Condition/cond-1" }, rank: 1 }],
    hospitalization: {
        admitSource: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/admit-source", code: "gp" }] },
        dietPreference: [{ text: "Vegetarian" }],
    },
};

describe("demo: migrating an Encounter across FHIR releases", () => {
    test("R4 → R5 maps the status, wraps the class and moves renamed elements", () => {
        const r5 = encounterR4ToR5(r4);

        expect(r5.status).toBe("completed");
        expect(r5.class?.[0]?.coding?.[0]?.code).toBe("AMB");
        expect(r5.actualPeriod?.start).toBe("2026-03-01T09:00:00Z");
        expect(r5.participant?.[0]?.actor?.reference).toBe("Practitioner/dr-smith");
        // dietPreference moved from hospitalization to the Encounter itself.
        expect(r5.dietPreference?.[0]?.text).toBe("Vegetarian");
        expect(r5.admission?.admitSource?.coding?.[0]?.code).toBe("gp");
        expect(r5).toMatchSnapshot();
    });

    test("R5 → R6 carries the resource over unchanged", () => {
        const r5 = encounterR4ToR5(r4);

        expect(encounterR5ToR6(r5)).toEqual(r5);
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

    test("an R4 datatype is not an R5 datatype, even where the JSON is identical", () => {
        const period: R4.Period = { start: "2026-03-01T09:00:00Z" };

        // @ts-expect-error R4 and R5 datatypes are distinct types: `Extension` inlines every
        // `value[x]`, so the SampledData break below reaches every datatype through it.
        const naive: R5.Period = period;
        // @ts-expect-error R5 replaced SampledData.period with interval and a required intervalUnit.
        const sampled: R5.SampledData = { origin: { value: 0 }, period: 10, dimensions: 1 };

        const fixed: R5.SampledData = { origin: { value: 0 }, interval: 10, intervalUnit: "ms", dimensions: 1 };
        expect([naive, sampled, fixed]).toBeDefined();
    });

    test("R4 status codes that R5 dropped", () => {
        // @ts-expect-error R5 has no "finished"; it is "completed".
        const finished: R5.Encounter["status"] = "finished";
        // @ts-expect-error R5 has no "onleave"; it is "on-hold".
        const onleave: R5.Encounter["status"] = "onleave";

        const completed: R5.Encounter["status"] = "completed";
        expect([finished, onleave, completed]).toBeDefined();
    });

    test("a status table that misses an R4 code does not compile", () => {
        // @ts-expect-error "arrived", "triaged", … are missing — see `encounterStatusR4ToR5` for the full table.
        const partial: Record<R4.Encounter["status"], R5.Encounter["status"]> = { planned: "planned" };
        expect(partial).toBeDefined();
    });

    test("class went from one Coding to a list of CodeableConcept", () => {
        // @ts-expect-error A single Coding is not a CodeableConcept[].
        const single: R5.Encounter = { resourceType: "Encounter", status: "completed", class: { code: "AMB" } };

        const list: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            class: [{ coding: [{ code: "AMB" }] }],
        };
        expect([single, list]).toBeDefined();
    });

    test("renamed elements", () => {
        const period = { start: "2026-03-01T09:00:00Z" };
        // @ts-expect-error `period` is `actualPeriod` in R5.
        const oldPeriod: R5.Encounter = { resourceType: "Encounter", status: "completed", period };
        // @ts-expect-error `hospitalization` is `admission` in R5.
        const oldAdmission: R5.Encounter = { resourceType: "Encounter", status: "completed", hospitalization: {} };
        const oldActor: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            // @ts-expect-error `participant.individual` is `participant.actor` in R5.
            participant: [{ individual: { reference: "Practitioner/dr-smith" } }],
        };

        const renamed: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            actualPeriod: period,
            admission: {},
            participant: [{ actor: { reference: "Practitioner/dr-smith" } }],
        };
        expect([oldPeriod, oldAdmission, oldActor, renamed]).toBeDefined();
    });

    test("reasonCode and reasonReference merged into reason[].value", () => {
        const old: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            // @ts-expect-error `reasonCode` no longer exists in R5.
            reasonCode: [{ text: "Follow-up" }],
        };

        const merged: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            reason: [{ value: [{ concept: { text: "Follow-up" } }, { reference: { reference: "Condition/cond-1" } }] }],
        };
        expect([old, merged]).toBeDefined();
    });

    test("R5 → R6 needs no conversion: R6 only widened basedOn", () => {
        const r5: R5.Encounter = {
            resourceType: "Encounter",
            status: "completed",
            basedOn: [{ reference: "ServiceRequest/sr-1" }],
        };

        // No error: an R5 Encounter is an R6 Encounter.
        const r6: R6.Encounter = r5;
        // R6 also accepts targets R5 did not, such as a NutritionOrder.
        const widened: R6.Encounter = { ...r6, basedOn: [{ reference: "NutritionOrder/no-1" }] };
        expect(widened.basedOn?.[0]?.reference).toBe("NutritionOrder/no-1");
    });
});

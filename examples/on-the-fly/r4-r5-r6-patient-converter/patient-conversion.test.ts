import { describe, expect, test } from "bun:test";
import { patientR4ToR5, patientR5ToR6 } from "./converter";
import type { HumanName as HumanNameR4 } from "./fhir-types/hl7-fhir-r4-core/HumanName";
import type { Patient as PatientR4 } from "./fhir-types/hl7-fhir-r4-core/Patient";
import type { Dosage as DosageR5 } from "./fhir-types/hl7-fhir-r5-core/Dosage";
import type { HumanName as HumanNameR5 } from "./fhir-types/hl7-fhir-r5-core/HumanName";
import type { Patient as PatientR5 } from "./fhir-types/hl7-fhir-r5-core/Patient";
import type { SampledData as SampledDataR5 } from "./fhir-types/hl7-fhir-r5-core/SampledData";
import type { Patient as PatientR6 } from "./fhir-types/hl7-fhir-r6-core/Patient";

describe("demo: migrating a Patient across FHIR releases", () => {
    const r4: PatientR4 = {
        resourceType: "Patient",
        id: "pt-1",
        active: true,
        name: [{ family: "Chalmers", given: ["Peter"] }],
        gender: "male",
        birthDate: "1974-12-25",
        maritalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-MaritalStatus", code: "M" }] },
        communication: [{ language: { coding: [{ system: "urn:ietf:bcp:47", code: "en-GB" }] }, preferred: true }],
        contact: [
            {
                relationship: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0131", code: "N" }] }],
                name: { family: "du Marché", given: ["Bénédicte"] },
            },
        ],
    };

    test("R4 → R5 carries the resource over unchanged", () => {
        const r5 = patientR4ToR5(r4);

        expect(r5.communication?.[0]?.language.coding?.[0]?.code).toBe("en-GB");
        expect(r5).toMatchSnapshot();
    });

    test("R5 → R6 moves contact.relationship to contact.role", () => {
        const r6 = patientR5ToR6(patientR4ToR5(r4));

        expect(r6.contact?.[0]?.relationship).toBeUndefined();
        expect(r6.contact?.[0]?.role?.[0]?.coding?.[0]?.code).toBe("N");
        expect(r6).toMatchSnapshot();
    });
});

describe("demo: type errors a cross-release conversion has to resolve", () => {
    // Each `@ts-expect-error` marks a conversion the compiler rejects; the line after it is the fix.
    // `tsc --project` runs over this file, so a directive that stops erroring fails the build.

    test("an R4 resource is not an R5 resource, even where the JSON is identical", () => {
        const r4: PatientR4 = { resourceType: "Patient", name: [{ family: "Chalmers" }] };

        // @ts-expect-error R4 and R5 datatypes are distinct types: `Extension` inlines every
        // `value[x]`, so the SampledData and Dosage breaks below reach every datatype through it.
        const naive: PatientR5 = r4;
        // @ts-expect-error The same holds for a datatype that did not change at all.
        const name: HumanNameR5 = {} as HumanNameR4;

        const converted: PatientR5 = patientR4ToR5(r4);
        expect([naive, name]).toBeDefined();
        expect(converted).toMatchSnapshot();
    });

    test("R5 replaced SampledData.period with interval and a required intervalUnit", () => {
        // @ts-expect-error `period` no longer exists in R5.
        const oldField: SampledDataR5 = { origin: { value: 0 }, period: 10, intervalUnit: "ms", dimensions: 1 };
        // @ts-expect-error `intervalUnit` is required in R5.
        const missingUnit: SampledDataR5 = { origin: { value: 0 }, interval: 10, dimensions: 1 };

        const sampled: SampledDataR5 = { origin: { value: 0 }, interval: 10, intervalUnit: "ms", dimensions: 1 };
        expect([oldField, missingUnit]).toBeDefined();
        expect(sampled).toMatchSnapshot();
    });

    test("R5 widened Dosage.maxDosePerPeriod from one Ratio to a list", () => {
        const perDay = { numerator: { value: 4 }, denominator: { value: 1, unit: "d" } };

        // @ts-expect-error R4 allowed a single Ratio; R5 takes Ratio[].
        const single: DosageR5 = { maxDosePerPeriod: perDay };

        const dosage: DosageR5 = { maxDosePerPeriod: [perDay] };
        expect(single).toBeDefined();
        expect(dosage).toMatchSnapshot();
    });

    test("R5 → R6 compiles without a converter, so the compiler cannot catch the superseded field", () => {
        const r5: PatientR5 = {
            resourceType: "Patient",
            contact: [
                {
                    relationship: [
                        { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0131", code: "N" }] },
                    ],
                },
            ],
        };

        // No error: R6 only added fields and kept `contact.relationship` next to its replacement `role`.
        const naive: PatientR6 = r5;
        expect(naive.contact?.[0]?.role).toBeUndefined();

        expect(patientR5ToR6(r5).contact?.[0]?.role?.[0]?.coding?.[0]?.code).toBe("N");
    });
});

describe("generated types across releases", () => {
    // R5 added "C" (common law); R4's bundled copy of the CodeSystem does not have it.
    test("each release keeps its own terminology", async () => {
        const maritalStatusOf = async (pkgDir: string) => {
            const src = await Bun.file(`${import.meta.dir}/fhir-types/${pkgDir}/Patient.ts`).text();
            const line = src.split("\n").find((l) => l.includes("maritalStatus"));
            return [...(line ?? "").matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
        };

        expect(await maritalStatusOf("hl7-fhir-r4-core")).toContain("P");
        expect(await maritalStatusOf("hl7-fhir-r4-core")).not.toContain("C");
        expect(await maritalStatusOf("hl7-fhir-r5-core")).toContain("C");
        expect(await maritalStatusOf("hl7-fhir-r6-core")).toContain("C");
    });
});

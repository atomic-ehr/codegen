import { describe, expect, test } from "bun:test";
import { encounterR4ToR5 } from "./converter";
import { withR5Extensions } from "./extension";
import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";

const TRACE = "http://example.org/fhir/StructureDefinition/monitoring-trace";

// A valid R4 Encounter whose period carries a SampledData extension. Period itself did not change
// between R4 and R5, but SampledData did: `period` became `interval` plus a required `intervalUnit`.
const r4: R4.Encounter = {
    resourceType: "Encounter",
    status: "finished",
    class: { code: "AMB" },
    period: {
        start: "2026-03-01T09:00:00Z",
        extension: [
            { url: TRACE, valueSampledData: { origin: { value: 0 }, period: 10, dimensions: 1, data: "1 2 3" } },
        ],
    },
};

describe("demo: converting extension values whose datatype changed", () => {
    test("a SampledData inside an extension is converted wherever it sits", () => {
        const r5 = encounterR4ToR5(r4);

        expect(r5.actualPeriod?.extension?.[0]?.valueSampledData).toEqual({
            origin: { value: 0 },
            interval: 10,
            intervalUnit: "ms",
            dimensions: 1,
            data: "1 2 3",
        });
    });

    test("variants the example leaves out fail loudly instead of passing through", () => {
        const withDosage: R4.Encounter = {
            ...r4,
            period: { extension: [{ url: TRACE, valueDosage: { maxDosePerPeriod: { numerator: { value: 1 } } } }] },
        };

        expect(() => encounterR4ToR5(withDosage)).toThrow("not implemented");
    });

    test("RelatedArtifact fails loudly instead of retaining its removed URL field", () => {
        const withArtifact: R4.Encounter = {
            ...r4,
            period: {
                extension: [
                    {
                        url: TRACE,
                        extension: [
                            {
                                url: "artifact",
                                valueRelatedArtifact: { type: "documentation", url: "https://example.org/doc" },
                            },
                        ],
                    },
                ],
            },
        };

        expect(() => encounterR4ToR5(withArtifact)).toThrow("valueRelatedArtifact is not implemented");
    });

    test("an R4 datatype becomes an R5 one once its extensions are converted", () => {
        const period: R4.Period = { start: "2026-03-01T09:00:00Z" };

        // @ts-expect-error Both carry `extension?: Extension[]`, and R5's Extension holds the changed SampledData.
        const naive: R5.Period = period;
        // No cast: the result type says every extension slot holds R5 extensions.
        const converted: R5.Period = withR5Extensions(period);

        expect([naive, converted]).toBeDefined();
    });

    test("a datatype that itself changed still has to be converted", () => {
        const sampled: R4.SampledData = { origin: { value: 0 }, period: 10, dimensions: 1 };

        // @ts-expect-error Converting extensions does not help: R5 SampledData requires intervalUnit.
        const naive: R5.SampledData = withR5Extensions(sampled);

        expect(naive).toBeDefined();
    });
});

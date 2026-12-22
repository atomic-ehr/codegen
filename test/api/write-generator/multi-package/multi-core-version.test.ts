import { describe, expect, it } from "bun:test";
import { ensureDependency, inPackage } from "@atomic-ehr/fhir-canonical-manager/patch";
import { APIBuilder } from "@root/api/builder";
import type { TreeShakeConf } from "@root/typeschema/ir/types";
import { mkSilentLogger } from "@typeschema-test/utils";

const PATIENT = "http://hl7.org/fhir/StructureDefinition/Patient";

const RELEASE_KEYS = ["hl7.fhir.r4.core#4.0.1", "hl7.fhir.r5.core#5.0.0", "hl7.fhir.r6.core#6.0.0-ballot2"];

const generate = (treeShake: TreeShakeConf) =>
    new APIBuilder({ logger: mkSilentLogger() })
        .fromPackage("hl7.fhir.r4.core#4.0.1")
        .fromPackage("hl7.fhir.r5.core#5.0.0")
        .fromPackage("hl7.fhir.r6.core#6.0.0-ballot2")
        .typeSchema({ treeShake })
        .typescript({ inMemoryOnly: true, withDebugComment: false, generateProfile: false })
        .throwException()
        .generate();

/** Emitted Patient modules for a single root, or the error generation stops with. */
const rootOutcome = async (pkgKey: string): Promise<string[] | string> => {
    try {
        const result = await generate({ [pkgKey]: { [PATIENT]: {} } });
        return Object.keys(result.filesGenerated.typescript ?? {})
            .filter((path) => path.endsWith("/Patient.ts"))
            .sort();
    } catch (e) {
        return `throws: ${(e as Error).message}`;
    }
};

describe("Multiple core releases in one build", async () => {
    // All three releases provide the Patient canonical, so each key names its release.
    const result = await generate(Object.fromEntries(RELEASE_KEYS.map((key) => [key, { [PATIENT]: {} }])));

    it("every emitted module, by release", () => {
        expect(Object.keys(result.filesGenerated.typescript ?? {}).sort()).toMatchSnapshot();
    });

    it("where a single tree-shake root lands, by package key", async () => {
        const keys = [
            "hl7.fhir.r4.core",
            "hl7.fhir.r5.core",
            ...RELEASE_KEYS,
            "hl7.fhir.r4.core#9.9.9",
            "totally.bogus.package",
        ];
        const outcomes: Record<string, string[] | string> = {};
        for (const key of keys) outcomes[key] = await rootOutcome(key);
        expect(outcomes).toMatchSnapshot();
    }, 120_000);
});

describe("Terminology per release in one build", async () => {
    // R5 and R6 moved the HL7 terminology CodeSystems out to hl7.terminology without declaring a
    // dependency on it; the patch adds that edge, which also installs the package. R4 keeps its own
    // bundled copy, which lacks "C" (common law).
    const result = await new APIBuilder({
        logger: mkSilentLogger(),
        canonicalManager: {
            patches: {
                packageJson: [
                    inPackage("hl7.fhir.r5.core", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
                    inPackage("hl7.fhir.r6.core", [ensureDependency({ "hl7.terminology": "6.0.2" })]),
                ],
            },
        },
    })
        .fromPackage("hl7.fhir.r4.core#4.0.1")
        .fromPackage("hl7.fhir.r5.core#5.0.0")
        .fromPackage("hl7.fhir.r6.core#6.0.0-ballot2")
        .typeSchema({ treeShake: Object.fromEntries(RELEASE_KEYS.map((key) => [key, { [PATIENT]: {} }])) })
        .typescript({ inMemoryOnly: true, withDebugComment: false, generateProfile: false })
        .throwException()
        .generate();

    it("the maritalStatus binding, by release", () => {
        const lines = Object.fromEntries(
            Object.entries(result.filesGenerated.typescript ?? {})
                .filter(([path]) => path.endsWith("/Patient.ts"))
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([path, src]) => [
                    path,
                    src
                        .split("\n")
                        .find((l) => l.includes("maritalStatus"))
                        ?.trim(),
                ]),
        );
        expect(lines).toMatchSnapshot();
    });
});

describe("Python models per release in one build", async () => {
    const result = await new APIBuilder({ logger: mkSilentLogger() })
        .fromPackage("hl7.fhir.r4.core#4.0.1")
        .fromPackage("hl7.fhir.r5.core#5.0.0")
        .fromPackage("hl7.fhir.r6.core#6.0.0-ballot2")
        .typeSchema({ treeShake: Object.fromEntries(RELEASE_KEYS.map((key) => [key, { [PATIENT]: {} }])) })
        .python({ inMemoryOnly: true, client: "none" })
        .throwException()
        .generate();

    it("where Patient is imported and rebuilt, by __init__.py", () => {
        const lines = Object.fromEntries(
            Object.entries(result.filesGenerated.python ?? {})
                .filter(([path]) => path.endsWith("/__init__.py"))
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([path, src]) => [
                    path,
                    src.split("\n").filter((l) => l.includes(".patient import") || l === "Patient.model_rebuild()"),
                ]),
        );
        expect(lines).toMatchSnapshot();
    });
});

describe("C# types per release in one build", async () => {
    const result = await new APIBuilder({ logger: mkSilentLogger() })
        .fromPackage("hl7.fhir.r4.core#4.0.1")
        .fromPackage("hl7.fhir.r5.core#5.0.0")
        .fromPackage("hl7.fhir.r6.core#6.0.0-ballot2")
        .typeSchema({ treeShake: Object.fromEntries(RELEASE_KEYS.map((key) => [key, { [PATIENT]: {} }])) })
        .csharp({ inMemoryOnly: true, rootNamespace: "FhirTypes" })
        .throwException()
        .generate();
    const files = Object.entries(result.filesGenerated.csharp ?? {}).sort(([a], [b]) => a.localeCompare(b));

    it("every emitted file, by namespace", () => {
        expect(
            Object.fromEntries(
                files.map(([path, src]) => [path, src.split("\n").filter((l) => l.startsWith("namespace "))]),
            ),
        ).toMatchSnapshot();
    });

    it("how many times each file declares Coding and ResourceDictionary", () => {
        const declarations = (name: string) =>
            Object.fromEntries(
                files
                    .map(
                        ([path, src]) =>
                            [path, src.match(new RegExp(`\\bclass ${name}\\b`, "g"))?.length ?? 0] as const,
                    )
                    .filter(([, count]) => count > 0),
            );
        expect({
            Coding: declarations("Coding"),
            ResourceDictionary: declarations("ResourceDictionary"),
        }).toMatchSnapshot();
    });
});

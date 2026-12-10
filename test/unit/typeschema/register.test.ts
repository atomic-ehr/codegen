import { describe, expect, it } from "bun:test";
import { CanonicalManager } from "@atomic-ehr/fhir-canonical-manager";
import { ensureDependency, inPackage } from "@atomic-ehr/fhir-canonical-manager/patch";
import type { FHIRSchema } from "@atomic-ehr/fhirschema";
import { type CanonicalUrl, enrichFHIRSchema, type Name, type PkgName } from "@root/typeschema/types";
import {
    mergeFsElementProps,
    registerFromManager,
    registerFromPackageMetas,
    resolveFsElementGenealogy,
} from "@typeschema/register";

type PFS = Partial<FHIRSchema>;

const testPkg = { name: "test", version: "0.0.0" };

const resolveFsElementGenealogyT = (pfss: PFS[], path: string[]) => {
    return resolveFsElementGenealogy(
        pfss.map((pfs) => enrichFHIRSchema(pfs as FHIRSchema, pfs.package_meta ?? testPkg)),
        path,
    );
};

describe("Register tests", async () => {
    const r4Package = { name: "hl7.fhir.r4.core", version: "4.0.1" };
    const r4 = await registerFromPackageMetas([r4Package], {});

    it("ensureCanonicalUrl", () => {
        expect(r4.ensureSpecializationCanonicalUrl("Patient" as Name)).toBe(
            "http://hl7.org/fhir/StructureDefinition/Patient" as CanonicalUrl,
        );
    });

    describe("Structure definition", () => {
        it("should return all StructureDefinitions", () => {
            const patientSD = r4.resolveSd(
                r4Package,
                "http://hl7.org/fhir/StructureDefinition/Patient" as CanonicalUrl,
            );
            expect(patientSD).toBeDefined();
        });
    });

    describe("FHIR Schema", () => {
        it("should return all FHIRSchemas", () => {
            const patientFS = r4.resolveFs(
                r4Package,
                "http://hl7.org/fhir/StructureDefinition/Patient" as CanonicalUrl,
            );
            if (!patientFS) {
                throw new Error("Patient FHIRSchema not found");
            }
            expect(patientFS).toBeDefined();
            expect(patientFS.package_meta).toMatchObject(r4Package);
        });
    });

    describe("Genealogy", () => {
        const pat = r4.resolveFsGenealogy(r4Package, "http://hl7.org/fhir/StructureDefinition/Patient" as CanonicalUrl);
        if (!pat) {
            throw new Error("Patient genealogy not found");
        }

        it("resolves the Patient genealogy and its gender binding", () => {
            expect(pat.map((fs) => fs.url)).toMatchObject([
                "http://hl7.org/fhir/StructureDefinition/Patient",
                "http://hl7.org/fhir/StructureDefinition/DomainResource",
                "http://hl7.org/fhir/StructureDefinition/Resource",
            ]);

            expect(resolveFsElementGenealogy(pat, ["gender"])).toMatchObject([
                {
                    binding: {
                        bindingName: "AdministrativeGender",
                        strength: "required",
                        valueSet: "http://hl7.org/fhir/ValueSet/administrative-gender|4.0.1",
                    },
                    isSummary: true,
                    short: "male | female | other | unknown",
                    type: "code",
                },
            ]);
        });
    });

    describe("resolve element genealogy", () => {
        const flatGenealogy = [
            {
                base: "A" as CanonicalUrl,
                url: "B" as CanonicalUrl,
                required: ["foo"],
                elements: {
                    foo: { min: 1 },
                    bar: { min: 12 },
                },
            },
            {
                url: "A" as CanonicalUrl,
                elements: {
                    foo: { type: "string", array: true },
                    bar: { type: "code", array: true, min: 0 },
                },
            },
        ];

        it("resolves and merges flat genealogy", () => {
            expect(resolveFsElementGenealogyT(flatGenealogy, ["foo"])).toMatchObject([
                { min: 1 },
                { array: true, type: "string" },
            ]);
            expect(mergeFsElementProps(resolveFsElementGenealogyT(flatGenealogy, ["foo"]))).toMatchObject({
                array: true,
                min: 1,
                type: "string",
            });

            expect(resolveFsElementGenealogyT(flatGenealogy, ["bar"])).toMatchObject([
                { min: 12 },
                { array: true, min: 0, type: "code" },
            ]);
            expect(mergeFsElementProps(resolveFsElementGenealogyT(flatGenealogy, ["bar"]))).toMatchObject({
                array: true,
                min: 12,
                type: "code",
            });
        });

        const deepGenealogy = [
            {
                base: "A" as CanonicalUrl,
                url: "B" as CanonicalUrl,
                required: ["foo"],
                elements: {
                    foo: { elements: { bar: { type: "string", min: 1 } } },
                },
            },
            {
                url: "A" as CanonicalUrl,
                elements: {
                    foo: { type: "string", elements: { bar: { type: "string", array: true } } },
                },
            },
        ];

        it("resolves and merges deep (nested) genealogy", () => {
            expect(resolveFsElementGenealogyT(deepGenealogy, ["foo"])).toMatchObject([
                { elements: { bar: { min: 1, type: "string" } } },
                { elements: { bar: { array: true, type: "string" } }, type: "string" },
            ]);
            expect(mergeFsElementProps(resolveFsElementGenealogyT(deepGenealogy, ["foo"]))).toMatchObject({
                type: "string",
            });

            expect(resolveFsElementGenealogyT(deepGenealogy, ["foo", "bar"])).toMatchObject([
                { min: 1, type: "string" },
                { array: true, type: "string" },
            ]);
            expect(mergeFsElementProps(resolveFsElementGenealogyT(deepGenealogy, ["foo", "bar"]))).toMatchObject({
                array: true,
                min: 1,
                type: "string",
            });
        });
    });
});

describe("cyclic package dependencies", () => {
    it("registerFromManager terminates on a dependency cycle", async () => {
        // a ↔ b mutually depend (like hl7.terminology.r5 ↔ hl7.fhir.uv.extensions.r5).
        // Without memoizing each package before recursing into its deps, the walk recurses
        // forever; each unique package should be visited exactly once. The search-call cap
        // makes a regression fail fast (red) instead of slowly exhausting memory.
        const deps: Record<string, string[]> = { a: ["b"], b: ["a"] };
        let searchCalls = 0;
        const manager = {
            packages: async () => Object.keys(deps).map((name) => ({ name, version: "1.0.0" })),
            packageJson: async (name: string) => ({
                name,
                version: "1.0.0",
                dependencies: Object.fromEntries((deps[name] ?? []).map((d) => [d, "1.0.0"])),
            }),
            search: async () => {
                if (++searchCalls > 10) throw new Error("dependency walk did not terminate on cycle");
                return [];
            },
        } as unknown as Parameters<typeof registerFromManager>[0];

        const reg = await registerFromManager(manager, { focusedPackages: [{ name: "a", version: "1.0.0" }] });

        expect(searchCalls).toBe(2); // each package scanned exactly once
        expect(reg.resolver["a#1.0.0"]).toBeDefined();
        expect(reg.resolver["b#1.0.0"]).toBeDefined();
    });
});

describe("package-agnostic canonical resolution", async () => {
    // R5 publishes StructureDefinition-Base; R4 does not and is registered first.
    const r4 = { name: "hl7.fhir.r4.core", version: "4.0.1" };
    const reg = await registerFromPackageMetas([r4, { name: "hl7.fhir.r5.core", version: "5.0.0" }], {});

    it("resolves a canonical held only by a later package", () => {
        const urls = ["http://hl7.org/fhir/StructureDefinition/Base", "http://example.org/nothing-here"];
        const resolved = Object.fromEntries(
            urls.map((url) => [url, reg.resolveAny(r4, url as CanonicalUrl)?.url ?? null]),
        );
        expect(resolved).toMatchSnapshot();
    });

    // R4 bundles its own copy of the THO CodeSystems; asking as R4 must yield that copy.
    it("prefers the asking package's own closure", () => {
        const maritalStatus = reg.resolveAny(
            r4,
            "http://terminology.hl7.org/CodeSystem/v3-MaritalStatus" as CanonicalUrl,
        );
        expect(maritalStatus?.concept?.some((c: { code?: string }) => c.code === "P")).toBe(true);
    });
});

describe("resolution depth", async () => {
    // R5 ships no HL7 terminology CodeSystems; the patch makes it depend on hl7.terminology@5.1.0,
    // which itself depends on hl7.fhir.r4.core. So R5 reaches v3-MaritalStatus through
    // R5 -> THO (depth 1) and R5 -> THO -> R4 (depth 2). R4 is also a focused package of its own.
    const pkgs = [
        { name: "hl7.fhir.r4.core", version: "4.0.1" },
        { name: "hl7.fhir.r5.core", version: "5.0.0" },
        { name: "hl7.terminology", version: "5.1.0" },
    ];
    const manager = CanonicalManager({
        packages: pkgs.map((p) => `${p.name}@${p.version}`),
        workingDir: ".codegen-cache/canonical-manager-cache",
        patches: { packageJson: [inPackage("hl7.fhir.r5.core", [ensureDependency({ "hl7.terminology": "5.1.0" })])] },
    });
    await manager.init();
    const reg = await registerFromManager(manager, { focusedPackages: pkgs });

    it("ranks a dependency by its distance from the asking package", () => {
        const maritalStatus = "http://terminology.hl7.org/CodeSystem/v3-MaritalStatus" as CanonicalUrl;
        const options = reg.resolutionTree()["hl7.fhir.r5.core" as PkgName]?.[maritalStatus];
        expect(options?.map((o) => `${o.pkg.name}@${o.pkg.version} depth ${o.deep}`)).toMatchSnapshot();
    });
});

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { APIBuilder } from "@root/api/builder";
import { mkErrorLogger, mkR4Register, type PFS, registerFs } from "@typeschema-test/utils";

// Slice names that normalize to one TypeScript identifier. Kept in memory because the test
// has to generate the same profile twice with the slices declared in a different order.

const pkg = { name: "mypackage", version: "0.0.0" };
const EXTENSION_URL = "http://example.org/StructureDefinition/noted";

const slice = (code: string, min = 0) => ({
    min,
    max: 1,
    match: { code: { coding: [{ system: "http://example.org/cs", code }] } },
    schema: { elements: {} },
});

const componentSlices = {
    "a-b": slice("dash", 1),
    "a.b": slice("dot"),
    a_b: slice("underscore"),
    "a/b": slice("slash"),
    // Differ in case only, and share their fallback name with the extension.
    Noted: slice("upper"),
    noted: slice("lower"),
    // Observation.status is required by the base only, so the profile does not restate it.
    status: slice("status"),
};

const reversed = <T>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).reverse());

const punctuationObservation = (slices: PFS["elements"]): PFS => ({
    derivation: "constraint",
    type: "Observation",
    name: "PunctuationObservation",
    kind: "resource",
    url: "http://example.org/StructureDefinition/punctuation",
    base: "http://hl7.org/fhir/StructureDefinition/Observation",
    package_meta: pkg,
    extensions: { noted: { url: EXTENSION_URL, min: 0, max: 1 } },
    elements: slices,
});

const generate = async (order: <T>(record: Record<string, T>) => Record<string, T>) => {
    const register = await mkR4Register();
    registerFs(register, {
        derivation: "constraint",
        type: "Extension",
        name: "noted",
        kind: "complex-type",
        url: EXTENSION_URL,
        base: "http://hl7.org/fhir/StructureDefinition/Extension",
        package_meta: pkg,
        elements: { valueString: { type: "string" } },
    });
    registerFs(
        register,
        punctuationObservation(
            order({
                category: {
                    slicing: {
                        slices: {
                            "a-b": {
                                min: 1,
                                max: 1,
                                match: { coding: [{ system: "http://example.org/cs", code: "category" }] },
                                schema: { elements: {} },
                            },
                        },
                    },
                },
                component: { slicing: { slices: order(componentSlices) } },
            }),
        ),
    );
    const result = await new APIBuilder({ register, logger: mkErrorLogger() })
        .typescript({ inMemoryOnly: true, withDebugComment: false, generateProfile: true })
        .generate();
    if (!result.success) throw new Error("Generation failed");
    return result.filesGenerated.typescript ?? {};
};

/** Every component setter with the discriminator code of the slice it must write. */
const COMPONENT_ACCESSORS = {
    ComponentA_bSlice: "dash",
    ComponentA_b: "dot",
    A_b: "slash",
    ComponentA_bSlice_2: "underscore",
    ComponentNotedSlice: "upper",
    ComponentNoted: "lower",
    ComponentStatus: "status",
};

describe("slice names that differ only in punctuation", async () => {
    const files = await generate((record) => record);
    const modulePath = Object.keys(files).find((name) => name.endsWith("Observation_PunctuationObservation.ts"));
    if (!modulePath) throw new Error("Profile module was not generated");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "slice-name-collision-"));
    afterAll(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    for (const [relPath, content] of Object.entries(files)) {
        const absPath = path.join(tmpDir, relPath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, content);
    }

    it("compiles", () => {
        const compilerOptions = {
            strict: true,
            module: "esnext",
            moduleResolution: "bundler",
            target: "esnext",
            skipLibCheck: true,
            noEmit: true,
        };
        fs.writeFileSync(path.join(tmpDir, "tsconfig.json"), JSON.stringify({ compilerOptions }));
        const tsc = Bun.resolveSync("typescript/bin/tsc", import.meta.dir);
        const { status, stdout, stderr } = spawnSync(process.execPath, [tsc, "-p", tmpDir], { encoding: "utf8" });
        expect(status, `${stdout}${stderr}`).toBe(0);
    }, 30_000);

    it("writes and reads each slice through its own match", async () => {
        const { PunctuationObservationProfile } = await import(path.join(tmpDir, modulePath));
        const profile = PunctuationObservationProfile.create({ status: "final", code: { text: "probe" } });
        const created = profile.toResource();
        // Required slices are seeded from the match of the slice in the same field.
        expect(created.category).toEqual([{ coding: [{ system: "http://example.org/cs", code: "category" }] }]);
        expect(created.component).toEqual([{ code: { coding: [{ system: "http://example.org/cs", code: "dash" }] } }]);

        for (const [name, code] of Object.entries(COMPONENT_ACCESSORS))
            profile[`set${name}`]({ valueString: `value-${code}` });
        profile.setCategoryA_b({ text: "category text" });
        profile.setNoted("extension text");

        for (const [name, code] of Object.entries(COMPONENT_ACCESSORS))
            expect(profile[`get${name}`]("raw")).toEqual({
                code: { coding: [{ system: "http://example.org/cs", code }] },
                valueString: `value-${code}`,
            });
        expect(profile.getCategoryA_b("raw").text).toBe("category text");
        expect(profile.toResource().component).toHaveLength(7);
        expect(profile.getNoted()).toBe("extension text");
        expect(profile.getStatus()).toBe("final");
    });

    it("assigns the same names whatever order the slices are declared in", async () => {
        const names = (source: string | undefined) =>
            [...(source ?? "").matchAll(/(?:export type|static readonly|public) (\w+).*/g)].map((m) => m[0]).sort();
        const other = await generate(reversed);
        expect(names(other[modulePath])).toEqual(names(files[modulePath]));
    });
});

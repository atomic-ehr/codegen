import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

// The generated tree is gitignored, so these snapshots are its only committed record.
const typesDir = `${import.meta.dir}/fhir-types`;

const releaseDirs = (): string[] => [...new Glob("*/").scanSync({ cwd: typesDir, onlyFiles: false })].sort();

/** The line declaring `field` on the Encounter itself, by release. */
const encounterLines = async (field: string): Promise<Record<string, string | undefined>> => {
    const lines: Record<string, string | undefined> = {};
    for (const dir of releaseDirs()) {
        const src = await Bun.file(`${typesDir}/${dir}/Encounter.ts`).text();
        const encounter = src.slice(src.indexOf("export interface Encounter extends"));
        lines[dir] = encounter
            .split("\n")
            .find((l) => l.trim().startsWith(`${field}:`) || l.trim().startsWith(`"${field}"`))
            ?.trim();
    }
    return lines;
};

describe("generated output", () => {
    test("every emitted module, by release", () => {
        expect([...new Glob("*/*.ts").scanSync(typesDir)].sort()).toMatchSnapshot();
    });

    test("the status binding, by release", async () => {
        expect(await encounterLines("status")).toMatchSnapshot();
    });

    // R5 bound class to the encounter-class codes, which live in hl7.terminology (see generate.ts).
    test("the class binding, by release", async () => {
        const lines = await encounterLines("class");
        expect(lines).toMatchSnapshot();
        expect(lines["hl7-fhir-r4-core"]).toBe('"class": Coding;');
        expect(lines["hl7-fhir-r5-core"]).toContain('"AMB"');
        expect(lines["hl7-fhir-r6-core"]).toContain('"AMB"');
    });
});

import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as Path from "node:path";
import { CanonicalManager } from "@atomic-ehr/fhir-canonical-manager";
import { APIBuilder, type GenerationReport } from "@root/api/builder";
import { mkSilentLogger } from "@typeschema-test/utils";

// Mixed roots: an npm package, three local folders and one archive. The derived local profile and
// the archive profile both constrain the base local profile, so every input must land in one index.
const r4 = { name: "hl7.fhir.r4.core", version: "4.0.1" };
const base = "http://example.test/StructureDefinition/batch-patient";
const profile = (id: string, type: string, baseDefinition: string, short: string) => ({
    resourceType: "StructureDefinition",
    id,
    url: `http://example.test/StructureDefinition/${id}`,
    version: "1.0.0",
    name: id.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase()),
    status: "active",
    fhirVersion: "4.0.1",
    kind: "resource",
    abstract: false,
    type,
    baseDefinition,
    derivation: "constraint",
    differential: { element: [{ id: `${type}.active`, path: `${type}.active`, min: 1, short }] },
});

const tmp = await fs.mkdtemp(Path.join(os.tmpdir(), "codegen-single-index-"));
// Canonical Manager places its npm install directory under process.cwd() even for an absolute
// workingDir, so the caches live in a relative, git-ignored directory.
const cache = Path.join(".codegen-cache", Path.basename(tmp));
afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(cache, { recursive: true, force: true });
});

const writeJson = async (path: string, value: unknown) => {
    await fs.mkdir(Path.dirname(path), { recursive: true });
    await fs.writeFile(path, JSON.stringify(value, null, 2));
};

const locals = {
    base: {
        dir: "base",
        sd: profile("batch-patient", "Patient", "http://hl7.org/fhir/StructureDefinition/Patient", "a"),
    },
    derived: { dir: "derived", sd: profile("batch-derived-patient", "Patient", base, "b") },
    group: {
        dir: "group",
        sd: profile("batch-group", "Group", "http://hl7.org/fhir/StructureDefinition/Group", "c"),
    },
};
for (const { dir, sd } of Object.values(locals)) await writeJson(Path.join(tmp, "src", dir, `${sd.id}.json`), sd);

const archiveSd = profile("batch-archive-patient", "Patient", base, "d");
const packArchive = async (root: string, sd: unknown): Promise<void> => {
    const staging = Path.join(tmp, "archive");
    await fs.rm(staging, { recursive: true, force: true });
    await writeJson(Path.join(staging, "package", "package.json"), {
        name: "fixture.batch.archive",
        version: "1.0.0",
        dependencies: { [r4.name]: r4.version },
    });
    await writeJson(Path.join(staging, "package", "StructureDefinition-batch-archive-patient.json"), sd);
    const archive = Path.join(root, "fixture.batch.archive-1.0.0.tgz");
    const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", staging, "package"]);
    if (tar.exitCode !== 0) throw new Error(tar.stderr.toString());
};
await packArchive(Path.join(tmp, "src"), archiveSd);

const addInputs = (builder: APIBuilder, root = Path.join(tmp, "src")): APIBuilder => {
    let next = builder.fromPackage(r4.name, r4.version);
    for (const { dir } of Object.values(locals)) {
        next = next.localStructureDefinitions({
            package: { name: `fixture.batch.${dir}`, version: "1.0.0" },
            path: Path.join(root, dir),
            dependencies: [r4],
        });
    }
    return (
        next
            .localTgzPackage(Path.join(root, "fixture.batch.archive-1.0.0.tgz"))
            .typeSchema({
                treeShake: Object.fromEntries(
                    [...Object.values(locals).map(({ dir, sd }) => [`fixture.batch.${dir}`, sd.url])]
                        .concat([
                            ["fixture.batch.archive", "http://example.test/StructureDefinition/batch-archive-patient"],
                        ])
                        .map(([pkg, url]) => [pkg, { [url as string]: {} }]),
                ),
            })
            .typescript({ inMemoryOnly: true, generateProfile: true, withDebugComment: false })
            // typeSchema() also registers the disk-writing IR report.
            .outputTo(Path.join(tmp, "out"))
    );
};

const indexCount = async (workingDir: string): Promise<number> =>
    Array.from(new Bun.Glob("**/index.v2.json").scanSync({ cwd: workingDir, onlyFiles: true })).length;

const generate = (workingDir: string, root?: string): Promise<GenerationReport> =>
    addInputs(new APIBuilder({ logger: mkSilentLogger(), canonicalManager: { workingDir } }), root).generate();

describe("one Canonical Manager index per package set", async () => {
    const batchedDir = Path.join(cache, "batched");
    const batched = await generate(batchedDir);

    // The manager the builder used to construct: every addition rebuilt the index for its prefix.
    const sequentialDir = Path.join(cache, "sequential");
    const sequential = await addInputs(
        new APIBuilder({
            logger: mkSilentLogger(),
            manager: CanonicalManager({ packages: [], workingDir: sequentialDir }),
        }),
    ).generate();

    it("builds one full index for a cold mixed-input generation", async () => {
        expect(batched.errors).toEqual([]);
        expect(await indexCount(batchedDir)).toBe(1);
        // Previous behavior: one index for the npm roots and one for each local folder and archive.
        expect(await indexCount(sequentialDir)).toBe(5);
    });

    it("generates the same artifacts as the per-addition rebuild", () => {
        expect(sequential.errors).toEqual([]);
        const files = batched.filesGenerated.typescript ?? {};
        expect(Object.keys(files).some((f) => f.includes("fixture-batch-archive"))).toBeTrue();
        expect(Object.keys(files).some((f) => f.includes("fixture-batch-derived"))).toBeTrue();
        expect(files).toEqual(sequential.filesGenerated.typescript ?? {});
    });

    it("rebuilds when a local folder or an archive at the same path changes", async () => {
        const root = Path.join(tmp, "changed");
        await fs.cp(Path.join(tmp, "src"), root, { recursive: true });
        const generated = (report: GenerationReport, pkg: string) =>
            Object.entries(report.filesGenerated.typescript ?? {})
                .filter(([f]) => f.includes(pkg))
                .map(([, content]) => content)
                .join("\n");
        const before = await generate(batchedDir, root);
        expect(generated(before, "fixture-batch-archive")).not.toContain('"gender"');
        expect(generated(before, "fixture-batch-group")).not.toContain('"quantity"');

        // Same path, same package version: only the archive content identifies the change.
        const gender = { id: "Patient.gender", path: "Patient.gender", min: 1 };
        await packArchive(root, { ...archiveSd, differential: { element: [gender] } });
        expect(generated(await generate(batchedDir, root), "fixture-batch-archive")).toContain('"gender"');

        const quantity = { id: "Group.quantity", path: "Group.quantity", min: 1 };
        await writeJson(Path.join(root, "group", `${locals.group.sd.id}.json`), {
            ...locals.group.sd,
            differential: { element: [quantity] },
        });
        expect(generated(await generate(batchedDir, root), "fixture-batch-group")).toContain('"quantity"');
    });

    it("reports a missing archive", async () => {
        const report = await new APIBuilder({
            logger: mkSilentLogger(),
            canonicalManager: { workingDir: Path.join(cache, "missing") },
        })
            .localTgzPackage(Path.join(tmp, "absent.tgz"))
            .typescript({ inMemoryOnly: true })
            .generate();
        expect(report.success).toBeFalse();
        expect(report.errors.join("\n")).toContain("TGZ archive not found");
    });

    it("reports an archive path that is not a gzip tarball", async () => {
        for (const invalid of [Path.join(tmp, "src"), Path.join(tmp, "src", "base", `${locals.base.sd.id}.json`)]) {
            const report = await new APIBuilder({
                logger: mkSilentLogger(),
                canonicalManager: { workingDir: Path.join(cache, "invalid") },
            })
                .localTgzPackage(invalid)
                .typescript({ inMemoryOnly: true })
                .generate();
            expect(report.success).toBeFalse();
            expect(report.errors).not.toEqual([]);
        }
    });
});

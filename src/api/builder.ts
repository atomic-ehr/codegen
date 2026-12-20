/**
 * High-Level API Builder
 *
 * Provides a fluent, chainable API for common codegen use cases with pre-built generators.
 * This builder pattern allows users to configure generation in a declarative way.
 */

import assert from "node:assert";
import * as fs from "node:fs";
import * as Path from "node:path";
import {
    CanonicalManager,
    type LocalPackageConfig,
    type PackageId,
    type PackageIndexMode,
    type Patches,
    type PreprocessContext,
    type ReportEntry,
    type TgzPackageConfig,
} from "@atomic-ehr/fhir-canonical-manager";
import { builtinPatches } from "@root/api/builtin-patches";
import { CSharp, type CSharpGeneratorOptions } from "@root/api/writer-generator/csharp/csharp";
import { Python, type PythonGeneratorOptions } from "@root/api/writer-generator/python/writer";
import { generateTypeSchemas } from "@root/typeschema";
import { promoteLogical } from "@root/typeschema/ir/logic-promotion";
import { treeShake } from "@root/typeschema/ir/tree-shake";
import type { IrConf } from "@root/typeschema/ir/types";
import { type Register, registerFromManager } from "@root/typeschema/register";
import { type PackageMeta, packageMetaToNpm } from "@root/typeschema/types";
import { mkTypeSchemaIndex, type TypeSchemaIndex } from "@root/typeschema/utils";
import type { CodegenLogManager } from "@root/utils/log";
import { mkLogger } from "@root/utils/log";
import { IntrospectionWriter, type IntrospectionWriterOptions } from "./writer-generator/introspection";
import { IrReportWriterWriter, type IrReportWriterWriterOptions } from "./writer-generator/ir-report";
import type { FileBasedMustacheGeneratorOptions } from "./writer-generator/mustache";
import * as Mustache from "./writer-generator/mustache";
import { TypeScript, type TypeScriptOptions } from "./writer-generator/typescript/writer";
import type { FileBuffer, FileSystemWriter, FileSystemWriterOptions, WriterOptions } from "./writer-generator/writer";

/**
 * Configuration of the CanonicalManager package loader. Everything in this block is forwarded
 * verbatim to the CanonicalManager the builder constructs; it is ignored when a prebuilt
 * `manager`/`register` is injected (they own their own configuration).
 */
export type CanonicalManagerOptions = {
    /** Custom FHIR package registry URL (default: https://fs.get-ig.org/pkgs/). */
    registry?: string;
    /** How a package's shipped `.index.json` is treated: trust it (`"use"`, default), heal a
     *  broken one with a directory scan (`"recover"`), or rebuild it unconditionally (`"regenerate"`). */
    packageIndex?: PackageIndexMode;
    /** Drop the CanonicalManager cache before loading packages. Note that this wipes the whole
     *  working directory, every cached package set included — pair it with a dedicated
     *  `workingDir` so unrelated callers keep their downloads. */
    dropCache?: boolean;
    /** Directory holding the downloaded packages and their processed cache
     *  (default: `.codegen-cache/canonical-manager-cache`). */
    workingDir?: string;
    /** Per-phase patch handlers (package-defect fixes; helpers on the `@atomic-ehr/fhir-canonical-manager/patch` subpath). */
    patches?: Partial<Patches>;
};

/** Stored generator configuration — read throughout a generation run. */
export interface APIBuilderOptions {
    outputDir: string;
    cleanOutput: boolean;
    throwException: boolean;
    typeSchema?: IrConf;
}

/** Old spellings of the loader configuration, each mapped onto `canonicalManager` with a
 *  deprecation warning; the whole block is deleted together in a future release. */
type DeprecatedLoaderOptions = {
    /** @deprecated Use `canonicalManager: { registry }`. */
    registry?: string;
    /** @deprecated Use `canonicalManager: { dropCache }`. */
    dropCanonicalManagerCache?: boolean;
    /** @deprecated Use `canonicalManager: { patches }`. */
    patches?: Partial<Patches>;
    /** @deprecated Use `canonicalManager: { patches }` with the CM `/patch` subpath helpers. */
    preprocessPackage?: (context: PreprocessContext) => PreprocessContext;
    /** @deprecated Use `canonicalManager: { packageIndex }`. */
    packageIndex?: PackageIndexMode;
    /** @deprecated Use `canonicalManager: { packageIndex: "regenerate" }`. */
    ignorePackageIndex?: boolean;
    /** @deprecated Pass the instance via `canonicalManager` instead. */
    manager?: ReturnType<typeof CanonicalManager>;
};

/** What the constructor accepts: stored options, input wiring, and the deprecated spellings. */
export type APIBuilderInput = Partial<APIBuilderOptions> &
    DeprecatedLoaderOptions & {
        /** The package loader: either its configuration (registry, packageIndex, dropCache,
         *  patches) for the manager the builder constructs, or a prebuilt CanonicalManager
         *  instance — interchangeable from the caller's side. */
        canonicalManager?: CanonicalManagerOptions | ReturnType<typeof CanonicalManager>;
        /** Apply the shipped input fixes (`src/api/builtin-patches.ts`) to the constructed
         *  loader. Defaults to true; `false` is the explicit opt-out. */
        builtinPatches?: boolean;
        register?: Register;
        logger?: CodegenLogManager;
    };

export type GenerationReport = {
    success: boolean;
    outputDir: string;
    /** Generated files nested by generator name, then by path: `filesGenerated[generator][path] = content`. */
    filesGenerated: Record<string, Record<string, string>>;
    errors: string[];
    warnings: string[];
    duration: number;
    /** CanonicalManager input-fix diagnostics (exclusions, index recoveries, deprecations).
     *  Absent when a prebuilt `register` is used; empty for packages served from cache. */
    inputReport?: ReportEntry[];
};

function countLinesByMatches(text: string): number {
    if (text === "") return 0;
    const m = text.match(/\n/g);
    return m ? m.length + 1 : 1;
}

const formatLoc = (loc: number): string => {
    if (loc >= 10000) return `${Math.round(loc / 1000)} kloc`;
    if (loc >= 1000) return `${(loc / 1000).toFixed(1)} kloc`;
    return `${loc} loc`;
};

export interface PrettyReportOptions {
    /** When a generator produces more than this many files, aggregate them by directory instead of listing each file. */
    fileLimit?: number;
}

const formatReportEntry = (entry: ReportEntry): string => {
    const pkg = (p: PackageId): string => `${p.name}@${p.version}`;
    switch (entry.kind) {
        case "exclusion":
            return `excluded ${entry.url} (${pkg(entry.package)}): ${entry.reason}`;
        case "index-recovery":
            return `recovered index for ${pkg(entry.package)}: ${entry.reason}, ${entry.recovered} resources`;
        case "deprecation":
            return `deprecation: ${entry.message}`;
        default:
            return JSON.stringify(entry);
    }
};

export const prettyReport = (report: GenerationReport, options: PrettyReportOptions = {}): string => {
    const { success, filesGenerated, errors, warnings, duration, inputReport } = report;
    const fileLimit = options.fileLimit ?? 20;
    const errorsStr = errors.length > 0 ? `Errors: ${errors.join(", ")}` : undefined;
    const warningsStr = warnings.length > 0 ? `Warnings: ${warnings.join(", ")}` : undefined;
    const inputFixesStr =
        inputReport && inputReport.length > 0
            ? [`Input fixes (${inputReport.length}):`, ...inputReport.map((e) => `  - ${formatReportEntry(e)}`)].join(
                  "\n",
              )
            : undefined;

    let totalFiles = 0;
    let totalLoc = 0;

    const aggregateByDir = (files: Record<string, number>): { dir: string; count: number; loc: number }[] => {
        const byDir: Record<string, { count: number; loc: number }> = {};
        for (const [p, loc] of Object.entries(files)) {
            const dir = Path.dirname(p);
            byDir[dir] ??= { count: 0, loc: 0 };
            byDir[dir].count += 1;
            byDir[dir].loc += loc;
        }
        return Object.entries(byDir)
            .map(([dir, v]) => ({ dir, count: v.count, loc: v.loc }))
            .sort((a, b) => a.dir.localeCompare(b.dir));
    };

    const groupStrs = Object.entries(filesGenerated).map(([name, files]) => {
        const locByPath: Record<string, number> = {};
        let groupLoc = 0;
        for (const [path, content] of Object.entries(files)) {
            const loc = countLinesByMatches(content);
            locByPath[path] = loc;
            groupLoc += loc;
        }
        const count = Object.keys(files).length;
        totalFiles += count;
        totalLoc += groupLoc;

        const header = `  ${name} (${count} files, ${formatLoc(groupLoc)}):`;
        if (count === 0) return header;
        if (count > fileLimit) {
            const dirs = aggregateByDir(locByPath);
            const dirLines = dirs.map((d) => `    - ${d.dir}/ (${d.count} files, ${formatLoc(d.loc)})`).join("\n");
            return `${header}\n${dirLines}`;
        }
        const fileLines = Object.entries(locByPath)
            .map(([p, loc]) => `    - ${p} (${loc} loc)`)
            .join("\n");
        return `${header}\n${fileLines}`;
    });

    return [
        `Generated files (${totalFiles} files, ${formatLoc(totalLoc)}):`,
        ...groupStrs,
        inputFixesStr,
        errorsStr,
        warningsStr,
        `Duration: ${Math.round(duration)}ms`,
        `Status: ${success ? "🟩 Success" : "🟥 Failure"}`,
    ]
        .filter((e) => e)
        .join("\n");
};

export interface LocalStructureDefinitionConfig {
    package: PackageMeta;
    path: string;
    dependencies?: PackageMeta[];
}

const cleanup = async (opts: APIBuilderOptions, logger: CodegenLogManager): Promise<void> => {
    logger.info(`Cleaning outputs...`);
    try {
        logger.info(`Clean ${opts.outputDir}`);
        fs.rmSync(opts.outputDir, { recursive: true, force: true });
    } catch (error) {
        logger.warn(`Error cleaning output directory: ${error instanceof Error ? error.message : String(error)}`);
    }
};

const PACKAGE_PATH_OR_URL_RE = /^(?:https?:\/\/|\.{0,2}\/)/;
const EXACT_PACKAGE_VERSION_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

const normalizedExactPackageVersion = (version: string): string | undefined => {
    const match = EXACT_PACKAGE_VERSION_RE.exec(version);
    if (!match) return undefined;
    const [, major, minor, patch, prerelease, build] = match;
    return `${major}.${minor}.${patch}${prerelease ?? ""}${build ?? ""}`;
};

const selectorAllowsResolvedVersion = (selector: string, resolvedVersion: string): boolean | undefined => {
    const declared = normalizedExactPackageVersion(selector);
    const resolved = normalizedExactPackageVersion(resolvedVersion);
    if (!declared || !resolved) return undefined;
    return declared === resolved;
};

const packageVersionConflicts = (packages: PackageMeta[]): string[][] => {
    const versionsByName: Record<string, Set<string>> = Object.create(null);
    for (const pkg of packages) {
        const version = normalizedExactPackageVersion(pkg.version);
        if (!version) continue;
        const versions = versionsByName[pkg.name] ?? new Set<string>();
        versions.add(version);
        versionsByName[pkg.name] = versions;
    }

    return Object.entries(versionsByName)
        .filter(([, versions]) => versions.size > 1)
        .map(([name, versions]) => [...versions].sort().map((version) => packageMetaToNpm({ name, version })))
        .sort(([left = ""], [right = ""]) => left.localeCompare(right));
};

const assertUnambiguousRootPackageVersions = (rootPackages: PackageMeta[]): void => {
    const conflicts = packageVersionConflicts(rootPackages);
    if (conflicts.length === 0) return;

    throw new Error(
        `Conflicting root package versions: ${conflicts.flat().join(", ")}. The canonical manager resolves one version per package name; select one version for each root package.`,
    );
};

const reportDependencyVersionMismatches = async (
    manager: ReturnType<typeof CanonicalManager>,
    resolvedRoots: PackageMeta[],
    result: GenerationReport,
    logger: CodegenLogManager,
): Promise<void> => {
    const resolvedPackages = typeof manager.packages === "function" ? await manager.packages() : resolvedRoots;
    const resolvedByName: Record<string, PackageMeta> = Object.create(null);
    for (const pkg of resolvedPackages) resolvedByName[pkg.name] = pkg;

    const seen = new Set<string>();
    for (const declaringPackage of [...resolvedPackages].sort((left, right) =>
        packageMetaToNpm(left).localeCompare(packageMetaToNpm(right)),
    )) {
        const manifest = await manager.packageJson(declaringPackage.name);
        for (const [dependencyName, selector] of Object.entries(manifest.dependencies ?? {}).sort(([left], [right]) =>
            left.localeCompare(right),
        )) {
            if (typeof selector !== "string") continue;
            const resolved = resolvedByName[dependencyName];
            if (!resolved || selectorAllowsResolvedVersion(selector, resolved.version) !== false) continue;
            const message = `${packageMetaToNpm(declaringPackage)} declares ${dependencyName}@${selector}, but the shared closure resolved ${packageMetaToNpm(resolved)}.`;
            if (seen.has(message)) continue;
            seen.add(message);
            logger.dryWarn("#packageVersionMismatch", message);
            result.warnings.push(message);
        }
    }
};

const packageMetaFromRef = (packageRef: string): PackageMeta | undefined => {
    if (PACKAGE_PATH_OR_URL_RE.test(packageRef) || packageRef.endsWith(".tgz")) return undefined;
    const separator = packageRef.lastIndexOf("@");
    if (separator <= 0) return { name: packageRef, version: "latest" };
    return { name: packageRef.slice(0, separator), version: packageRef.slice(separator + 1) || "latest" };
};

/**
 * High-Level API Builder class
 *
 * Provides a fluent interface for configuring and executing code generation
 * from FHIR packages or TypeSchema documents.
 */
export class APIBuilder {
    private options: APIBuilderOptions;
    private manager: ReturnType<typeof CanonicalManager>;
    private prebuiltRegister: Register | undefined;
    private managerInput: {
        npmPackages: string[];
        localSDs: LocalPackageConfig[];
        localTgzPackages: TgzPackageConfig[];
    };
    private logger: CodegenLogManager;
    private generators: { name: string; writer: FileSystemWriter }[] = [];
    private requestedPackages: PackageMeta[] = [];

    constructor(userOpts: APIBuilderInput = {}) {
        const defaultOpts: APIBuilderOptions = {
            outputDir: "./generated",
            cleanOutput: true,
            throwException: false,
        };
        const apiBuilderKeys: (keyof APIBuilderOptions)[] = [
            "outputDir",
            "cleanOutput",
            "throwException",
            "typeSchema",
        ];
        const opts: APIBuilderOptions = {
            ...defaultOpts,
            ...Object.fromEntries(apiBuilderKeys.filter((k) => userOpts[k] !== undefined).map((k) => [k, userOpts[k]])),
        };

        this.managerInput = {
            npmPackages: [],
            localSDs: [],
            localTgzPackages: [],
        };
        this.prebuiltRegister = userOpts.register;
        this.logger = userOpts.logger ?? mkLogger({ prefix: "api" });

        // `canonicalManager` takes either the loader's configuration or a prebuilt instance.
        const isManagerInstance = (
            value: CanonicalManagerOptions | ReturnType<typeof CanonicalManager>,
        ): value is ReturnType<typeof CanonicalManager> => typeof (value as { init?: unknown }).init === "function";
        if (userOpts.manager)
            this.logger.warn("'manager' is deprecated; pass the instance via 'canonicalManager' instead.");
        const injectedManager =
            userOpts.manager ??
            (userOpts.canonicalManager && isManagerInstance(userOpts.canonicalManager)
                ? userOpts.canonicalManager
                : undefined);
        if (injectedManager && userOpts.register) {
            throw new Error("Cannot provide both a CanonicalManager instance and 'register'. Use one or the other.");
        }
        const cmOptions =
            userOpts.canonicalManager && !isManagerInstance(userOpts.canonicalManager)
                ? userOpts.canonicalManager
                : undefined;

        // Fold the deprecated flat loader options into `canonicalManager`, warning per option so
        // callers migrate; setting an option in both styles is a conflict, not a preference.
        const cm: CanonicalManagerOptions = { ...cmOptions };
        const deprecatedCmOptions = [
            ["registry", "registry", userOpts.registry],
            ["packageIndex", "packageIndex", userOpts.packageIndex],
            ["dropCache", "dropCanonicalManagerCache", userOpts.dropCanonicalManagerCache],
            ["patches", "patches", userOpts.patches],
        ] as const;
        for (const [key, oldName, value] of deprecatedCmOptions) {
            if (value === undefined) continue;
            if (cm[key] !== undefined)
                throw new Error(`Cannot set both 'canonicalManager.${key}' and the deprecated '${oldName}'.`);
            this.logger.warn(
                `'${oldName}' is deprecated; use 'canonicalManager: { ${key} }' — it configures the CanonicalManager package loader.`,
            );
            (cm as Record<string, unknown>)[key] = value;
        }

        this.manager =
            injectedManager ??
            CanonicalManager({
                // generate() registers every root first and then calls init() once, so only the
                // complete package set is installed and indexed. `deferInit` comes from
                // patches/@atomic-ehr%2Ffhir-canonical-manager@0.0.28.patch; the spread keeps this
                // compiling against the stock declarations, whose runtime ignores the option.
                ...{ deferInit: true },
                packages: [],
                workingDir: cm.workingDir ?? ".codegen-cache/canonical-manager-cache",
                registry: cm.registry,
                dropCache: cm.dropCache,
                patches: {
                    packageJson: cm.patches?.packageJson ?? [],
                    indexEntry: [
                        ...((userOpts.builtinPatches ?? true) ? (builtinPatches.indexEntry ?? []) : []),
                        ...(cm.patches?.indexEntry ?? []),
                    ],
                    fhirResource: cm.patches?.fhirResource ?? [],
                },
                preprocessPackage: userOpts.preprocessPackage,
                packageIndex: cm.packageIndex,
                ignorePackageIndex: userOpts.ignorePackageIndex,
            });
        // Loader configuration only applies to a CM that this builder constructs; an injected
        // manager/register owns its own wiring.
        if (cmOptions && (injectedManager || userOpts.register)) {
            this.logger.warn("loader configuration is ignored when a prebuilt manager/`register` is provided.");
        }
        this.options = opts;
    }

    fromPackage(packageName: string, version?: string): APIBuilder {
        const packageMeta = { name: packageName, version: version || "latest" };
        this.requestedPackages.push(packageMeta);
        this.managerInput.npmPackages.push(packageMetaToNpm(packageMeta));
        return this;
    }

    fromPackageRef(packageRef: string): APIBuilder {
        const packageMeta = packageMetaFromRef(packageRef);
        if (packageMeta) this.requestedPackages.push(packageMeta);
        this.managerInput.npmPackages.push(packageRef);
        return this;
    }

    localStructureDefinitions(config: LocalStructureDefinitionConfig): APIBuilder {
        this.logger.info(`Registering local StructureDefinitions for ${config.package.name}@${config.package.version}`);
        this.requestedPackages.push(config.package);
        this.managerInput.localSDs.push({
            name: config.package.name,
            version: config.package.version,
            path: config.path,
            dependencies: config.dependencies?.map((dep) => packageMetaToNpm(dep)),
        });
        return this;
    }

    localTgzPackage(archivePath: string): APIBuilder {
        this.logger.info(`Registering local tgz package: ${archivePath}`);
        this.managerInput.localTgzPackages.push({ archivePath: Path.resolve(archivePath) });
        return this;
    }

    introspection(userOpts?: Partial<IntrospectionWriterOptions>): APIBuilder {
        const defaultWriterOpts: FileSystemWriterOptions = {
            logger: this.logger,
            outputDir: this.options.outputDir,
            inMemoryOnly: false,
        };
        const opts: IntrospectionWriterOptions = {
            ...defaultWriterOpts,
            ...Object.fromEntries(Object.entries(userOpts ?? {}).filter(([_, v]) => v !== undefined)),
        };

        const writer = new IntrospectionWriter(opts);
        this.generators.push({ name: "introspection", writer });
        this.logger.debug(`Configured introspection generator (${JSON.stringify(opts, undefined, 2)})`);
        return this;
    }

    typescript(userOpts: Partial<TypeScriptOptions>) {
        const defaultWriterOpts: WriterOptions = {
            logger: this.logger,
            outputDir: this.generatorOutputDir("/types"),
            tabSize: 4,
            withDebugComment: false,
            commentLinePrefix: "//",
            generateProfile: true,
        };
        const defaultTsOpts: TypeScriptOptions = {
            ...defaultWriterOpts,
            openResourceTypeSet: false,
            primitiveTypeExtension: true,
        };
        const opts: TypeScriptOptions = {
            ...defaultTsOpts,
            ...Object.fromEntries(Object.entries(userOpts).filter(([_, v]) => v !== undefined)),
        };
        if (opts.terminology?.enabled) this.wantsTerminologyTypes = true;
        const generator = new TypeScript(opts);
        this.generators.push({ name: "typescript", writer: generator });
        this.logger.debug(`Configured TypeScript generator (${JSON.stringify(opts, undefined, 2)})`);
        return this;
    }

    python(userOptions: Partial<PythonGeneratorOptions>): APIBuilder {
        const defaultWriterOpts: WriterOptions = {
            logger: this.logger,
            outputDir: this.options.outputDir,
            tabSize: 4,
            withDebugComment: false,
            commentLinePrefix: "#",
        };

        const defaultPyOpts: PythonGeneratorOptions = {
            ...defaultWriterOpts,
            rootPackageName: "fhir_types",
            fieldFormat: "camelCase",
            primitiveTypeExtension: false,
        };

        const opts: PythonGeneratorOptions = {
            ...defaultPyOpts,
            ...Object.fromEntries(Object.entries(userOptions).filter(([_, v]) => v !== undefined)),
        };

        const generator = new Python(opts);
        this.generators.push({ name: "python", writer: generator });
        this.logger.debug(`Configured python generator`);
        return this;
    }

    mustache(templatePath: string, userOpts: Partial<FileSystemWriterOptions & FileBasedMustacheGeneratorOptions>) {
        const defaultWriterOpts: FileSystemWriterOptions = {
            logger: this.logger,
            outputDir: this.options.outputDir,
        };
        const defaultMustacheOpts: Partial<FileBasedMustacheGeneratorOptions> = {
            meta: {
                timestamp: new Date().toISOString(),
                generator: "atomic-codegen",
            },
        };
        const opts = {
            ...defaultWriterOpts,
            ...defaultMustacheOpts,
            ...userOpts,
        };
        const generator = Mustache.createGenerator(templatePath, opts);
        this.generators.push({ name: `mustache[${templatePath}]`, writer: generator });
        this.logger.debug(`Configured TypeScript generator (${JSON.stringify(opts, undefined, 2)})`);
        return this;
    }

    csharp(userOptions: Partial<CSharpGeneratorOptions>): APIBuilder {
        const defaultWriterOpts: WriterOptions = {
            logger: this.logger,
            outputDir: this.generatorOutputDir("/types"),
            tabSize: 4,
            withDebugComment: false,
            commentLinePrefix: "//",
        };

        const defaultCSharpOpts: CSharpGeneratorOptions = {
            ...defaultWriterOpts,
            rootNamespace: "Fhir.Types",
        };

        const opts: CSharpGeneratorOptions = {
            ...defaultCSharpOpts,
            ...Object.fromEntries(Object.entries(userOptions).filter(([_, v]) => v !== undefined)),
        };

        const generator = new CSharp(opts);
        this.generators.push({ name: "csharp", writer: generator });
        this.logger.debug(`Configured C# generator`);
        return this;
    }

    /** Set by `outputTo`, to tell an explicit output directory from the default one. */
    private explicitOutputDir?: string;

    /** Output directory for a generator being configured now. `subdir` applies only when
     *  `outputTo` never named one. */
    private generatorOutputDir(subdir?: string): string {
        if (this.explicitOutputDir !== undefined) return this.explicitOutputDir;
        return subdir === undefined ? this.options.outputDir : Path.join(this.options.outputDir, subdir);
    }

    /**
     * Set the output directory for all generators, whenever they are configured
     */
    outputTo(directory: string): APIBuilder {
        this.logger.debug(`Setting output directory: ${directory}`);
        this.options.outputDir = directory;
        this.explicitOutputDir = directory;

        // Update all configured generators
        for (const gen of this.generators) {
            gen.writer.setOutputDir(directory);
        }

        return this;
    }

    throwException(enabled = true): APIBuilder {
        this.options.throwException = enabled;
        return this;
    }

    cleanOutput(enabled = true): APIBuilder {
        this.options.cleanOutput = enabled;
        return this;
    }

    /** Set when a TypeScript generator wants terminology modules: the emitted
     *  terminology types are derived from the generated CodeSystem type, so it
     *  must survive tree shaking even when the user's rules don't ask for it. */
    private wantsTerminologyTypes = false;

    typeSchema(cfg: IrConf) {
        this.options.typeSchema ??= {};
        if (cfg.treeShake) {
            assert(this.options.typeSchema.treeShake === undefined, "treeShake option is already set");
            this.options.typeSchema.treeShake = cfg.treeShake;
        }
        if (cfg.treeShakeDefaults) {
            assert(this.options.typeSchema.treeShakeDefaults === undefined, "treeShakeDefaults option is already set");
            this.options.typeSchema.treeShakeDefaults = cfg.treeShakeDefaults;
        }
        if (cfg.promoteLogical) {
            assert(this.options.typeSchema.promoteLogical === undefined, "promoteLogical option is already set");
            this.options.typeSchema.promoteLogical = cfg.promoteLogical;
        }
        if (cfg.resolveCollisions) {
            assert(this.options.typeSchema.resolveCollisions === undefined, "resolveCollisions option is already set");
            this.options.typeSchema.resolveCollisions = cfg.resolveCollisions;
        }
        this.irReport({});
        return this;
    }

    irReport(userOpts: Partial<IrReportWriterWriterOptions>) {
        const defaultWriterOpts: FileSystemWriterOptions = {
            logger: this.logger,
            outputDir: this.options.outputDir,
            inMemoryOnly: false,
        };
        const opts: IrReportWriterWriterOptions = {
            ...defaultWriterOpts,
            rootReadmeFileName: "README.md",
            ...Object.fromEntries(Object.entries(userOpts ?? {}).filter(([_, v]) => v !== undefined)),
        };

        const writer = new IrReportWriterWriter(opts);
        this.generators.push({ name: "ir-report", writer });
        this.logger.debug(`Configured ir-report generator (${JSON.stringify(opts, undefined, 2)})`);
        return this;
    }

    async generate(): Promise<GenerationReport> {
        const startTime = performance.now();
        const result: GenerationReport = {
            success: false,
            outputDir: this.options.outputDir,
            filesGenerated: {},
            errors: [],
            warnings: [],
            duration: 0,
        };

        this.logger.debug(`Starting generation with ${this.generators.length} generators`);
        try {
            assertUnambiguousRootPackageVersions(this.requestedPackages);
            // An all-in-memory run writes nothing, so wiping the output directory would only
            // destroy a previous run's files (and, for concurrent runs, each other's).
            const writesToDisk = this.generators.some((gen) => !gen.writer.opts.inMemoryOnly);
            if (this.options.cleanOutput && writesToDisk) await cleanup(this.options, this.logger);

            let register: Register;
            if (this.prebuiltRegister) {
                this.logger.info("Using prebuilt register");
                register = this.prebuiltRegister;
            } else {
                this.logger.info("Initialize Canonical Manager");
                // Add all packages before initialization
                if (this.managerInput.npmPackages.length > 0) {
                    await this.manager.addPackages(...this.managerInput.npmPackages.sort());
                }
                // Add local packages and archives
                const resolvedLocalPackages: PackageMeta[] = [];
                for (const config of this.managerInput.localSDs) {
                    resolvedLocalPackages.push(await this.manager.addLocalPackage(config));
                }
                for (const tgzArchive of this.managerInput.localTgzPackages) {
                    resolvedLocalPackages.push(await this.manager.addTgzPackage(tgzArchive));
                }
                // Initialize after all packages are registered
                const ref2meta = await this.manager.init();

                const packageMetas = Object.values(ref2meta);
                const resolvedRoots = [...packageMetas, ...resolvedLocalPackages];
                assertUnambiguousRootPackageVersions([...this.requestedPackages, ...resolvedRoots]);
                await reportDependencyVersionMismatches(this.manager, resolvedRoots, result, this.logger);
                register = await registerFromManager(this.manager, {
                    logger: this.logger.fork("reg"),
                    focusedPackages: packageMetas,
                });
                result.inputReport = this.manager.report();
            }

            const tsLogger = this.logger.fork("ts");

            const { schemas: typeSchemas, collisions } = await generateTypeSchemas(
                register,
                this.options.typeSchema?.resolveCollisions,
                tsLogger,
            );

            const irReport = {
                resolveCollisions: this.options.typeSchema?.resolveCollisions,
                collisions,
            };
            const tsIndexOpts = { register, irReport, logger: tsLogger };
            let tsIndex = mkTypeSchemaIndex(typeSchemas, tsIndexOpts);
            if (this.options.typeSchema?.treeShake) {
                let shake = this.options.typeSchema.treeShake;
                if (this.wantsTerminologyTypes) {
                    const codeSystemCanonical = "http://hl7.org/fhir/StructureDefinition/CodeSystem";
                    const provider = tsIndex.schemas.find((schema) => schema.identifier.url === codeSystemCanonical);
                    if (provider) {
                        const pkg = provider.identifier.package;
                        shake = { ...shake, [pkg]: { ...(shake[pkg] ?? {}), [codeSystemCanonical]: {} } };
                    }
                }
                tsIndex = treeShake(tsIndex, shake, this.options.typeSchema.treeShakeDefaults);
            }
            if (this.options.typeSchema?.promoteLogical)
                tsIndex = promoteLogical(tsIndex, this.options.typeSchema.promoteLogical);

            tsLogger.printTagSummary();

            this.logger.debug(`Executing ${this.generators.length} generators`);

            await this.executeGenerators(result, tsIndex);

            this.logger.info("Generation completed successfully");

            result.success = result.errors.length === 0;

            const totalFiles = Object.values(result.filesGenerated).reduce((n, f) => n + Object.keys(f).length, 0);
            this.logger.debug(`Generation completed: ${totalFiles} files`);
        } catch (error) {
            this.logger.error(`Code generation failed: ${error instanceof Error ? error.message : String(error)}`);
            result.errors.push(error instanceof Error ? error.message : String(error));
            if (this.options.throwException) throw error;
        }

        return {
            ...result,
            success: result.errors.length === 0,
            duration: performance.now() - startTime,
        };
    }

    /**
     * Clear all configuration and start fresh
     */
    reset(): APIBuilder {
        this.generators = [];
        return this;
    }

    /**
     * Get configured generators (for inspection)
     */
    getGenerators(): string[] {
        return this.generators.map((g) => g.name);
    }

    private async executeGenerators(result: GenerationReport, tsIndex: TypeSchemaIndex): Promise<void> {
        for (const gen of this.generators) {
            this.logger.info(`Generating ${gen.name}...`);

            try {
                await gen.writer.generateAsync(tsIndex);
                const fileBuffer: FileBuffer[] = gen.writer.writtenFiles();
                const files = (result.filesGenerated[gen.name] ??= {});
                fileBuffer.forEach((buf) => {
                    files[buf.relPath] = buf.content;
                });
                this.logger.info(`Generating ${gen.name} finished successfully`);
            } catch (error) {
                result.errors.push(
                    `${gen.name} generator failed: ${error instanceof Error ? error.message : String(error)}`,
                );
                if (this.options.throwException) throw error;
            }
        }
    }
}

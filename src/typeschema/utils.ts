import * as afs from "node:fs/promises";
import * as Path from "node:path";
import type { CodegenLog } from "@root/utils/log";
import * as YAML from "yaml";
import type { IrReport } from "./ir/types";
import type { Register } from "./register";
import {
    type BindingIdentifier,
    type BindingTypeSchema,
    type CanonicalUrl,
    type ChoiceFieldDeclaration,
    type ChoiceFieldInstance,
    type ComplexTypeIdentifier,
    type ComplexTypeTypeSchema,
    type ConstrainedChoiceInfo,
    concatIdentifiers,
    type Field,
    type FieldReference,
    type FieldSlicing,
    type GenericParam,
    type Identifier,
    isBindingSchema,
    isChoiceDeclarationField,
    isChoiceInstanceField,
    isComplexTypeIdentifier,
    isComplexTypeTypeSchema,
    isLogicalTypeSchema,
    isNestedTypeSchema,
    isProfileNestedTypeSchema,
    isProfileTypeSchema,
    isResourceIdentifier,
    isResourceTypeSchema,
    isSnapshotProfileIdentifier,
    isSnapshotProfileTypeSchema,
    isSpecializationTypeSchema,
    type LogicalIdentifier,
    type LogicalTypeSchema,
    type Name,
    type NestedIdentifier,
    type NestedTypeSchema,
    type PkgName,
    type PkgVersion,
    type PrimitiveIdentifier,
    type PrimitiveTypeSchema,
    type ProfileExtension,
    type ProfileIdentifier,
    type ProfileNestedIdentifier,
    type ProfileNestedTypeSchema,
    type ProfileTypeSchema,
    packageMetaToFhir,
    type ResourceIdentifier,
    type ResourceTypeSchema,
    type SnapshotProfileIdentifier,
    type SnapshotProfileTypeSchema,
    type SpecializationTypeSchema,
    snapshotIdentifier,
    type TypeFamily,
    type TypeSchema,
    type ValueSetIdentifier,
    type ValueSetTypeSchema,
} from "./types";

///////////////////////////////////////////////////////////
// TypeSchema processing

export const groupByPackages = <T extends { identifier: Identifier }>(typeSchemas: T[]): Record<PkgName, T[]> => {
    const grouped = {} as Record<PkgName, T[]>;
    for (const ts of typeSchemas) {
        const pkgName = ts.identifier.package;
        if (!grouped[pkgName]) grouped[pkgName] = [];
        grouped[pkgName].push(ts);
    }
    for (const [packageName, typeSchemas] of Object.entries(grouped)) {
        const dict: Record<string, T> = {};
        for (const ts of typeSchemas) {
            dict[JSON.stringify(ts.identifier)] = ts;
        }
        const tmp = Object.values(dict);
        tmp.sort((a, b) => a.identifier.name.localeCompare(b.identifier.name));
        grouped[packageName] = tmp;
    }
    return grouped;
};

const buildDependencyGraph = (schemas: SpecializationTypeSchema[]): Record<string, string[]> => {
    const nameToMap: Record<string, SpecializationTypeSchema> = {};
    for (const schema of schemas) {
        nameToMap[schema.identifier.name] = schema;
    }

    const graph: Record<string, string[]> = {};
    for (const schema of schemas) {
        const name = schema.identifier.name;
        const base = schema.base?.name;
        if (!graph[name]) {
            graph[name] = [];
        }
        if (base && nameToMap[base]) {
            graph[name].push(base);
        }
    }
    return graph;
};

const topologicalSort = (graph: Record<string, string[]>): string[] => {
    const sorted: string[] = [];
    const visited: Record<string, boolean> = {};
    const temp: Record<string, boolean> = {};

    const visit = (node: string) => {
        if (temp[node]) {
            throw new Error(`Graph has cycles ${node}`);
        }
        if (!visited[node]) {
            temp[node] = true;
            for (const neighbor of graph[node] ?? []) {
                visit(neighbor);
            }
            temp[node] = false;
            visited[node] = true;
            sorted.push(node);
        }
    };

    for (const node in graph) {
        if (!visited[node]) {
            visit(node);
        }
    }
    return sorted;
};

export const sortAsDeclarationSequence = (schemas: SpecializationTypeSchema[]): SpecializationTypeSchema[] => {
    const graph = buildDependencyGraph(schemas);
    const sorted = topologicalSort(graph);
    return sorted
        .map((name) => schemas.find((schema) => schema.identifier.name === name))
        .filter(Boolean) as SpecializationTypeSchema[];
};

///////////////////////////////////////////////////////////
// Type Family

/** Populate `typeFamily` on specialization schemas with transitive children grouped by kind. */
const populateTypeFamily = (schemas: TypeSchema[]): void => {
    const directChildrenByParent: Record<string, Identifier[]> = {};
    for (const schema of schemas) {
        if (!isSpecializationTypeSchema(schema) || !schema.base) continue;
        const parentUrl = schema.base.url;
        if (!directChildrenByParent[parentUrl]) directChildrenByParent[parentUrl] = [];
        directChildrenByParent[parentUrl].push(schema.identifier);
    }

    const transitiveCache: Record<string, Identifier[]> = {};
    const getTransitiveChildren = (parentUrl: string): Identifier[] => {
        if (transitiveCache[parentUrl]) return transitiveCache[parentUrl];
        const direct = directChildrenByParent[parentUrl] ?? [];
        const result: Identifier[] = [...direct];
        for (const child of direct) {
            result.push(...getTransitiveChildren(child.url));
        }
        transitiveCache[parentUrl] = result;
        return result;
    };

    for (const schema of schemas) {
        if (!isSpecializationTypeSchema(schema)) continue;
        const allChildren = getTransitiveChildren(schema.identifier.url);
        if (allChildren.length === 0) continue;
        const resources = allChildren.filter(isResourceIdentifier);
        const complexTypes = allChildren.filter(isComplexTypeIdentifier);
        const family: TypeFamily = {};
        if (resources.length > 0) family.resources = resources;
        if (complexTypes.length > 0) family.complexTypes = complexTypes;
        if (Object.keys(family).length > 0) schema.typeFamily = family;
    }
};

///////////////////////////////////////////////////////////
// Effective Reference Targets

/** Replace each abstract target by the concrete resources of its family, deduped by url
 *  and sorted so generated code does not depend on the order schemas were loaded in. */
const expandAbstractTargets = (
    resource: Identifier[],
    resolveType: (id: Identifier) => TypeSchema | undefined,
): Identifier[] => {
    const isAbstract = (id: Identifier): boolean => {
        const schema = resolveType(id);
        return !!schema && "abstractResource" in schema && schema.abstractResource === true;
    };

    const result: Identifier[] = [];
    const seen = new Set<string>();
    const push = (id: Identifier): void => {
        if (seen.has(id.url)) return;
        seen.add(id.url);
        result.push(id);
    };
    for (const target of resource) {
        if (!isAbstract(target)) {
            push(target);
            continue;
        }
        const schema = resolveType(target);
        const family = schema && "typeFamily" in schema ? (schema.typeFamily?.resources ?? []) : [];
        for (const member of family) {
            if (!isAbstract(member)) push(member);
        }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
};

/** Runs after `populateTypeFamily`, which supplies the descendants, and mutates in place as it does. */
const populateEffectiveReferences = (
    schemas: TypeSchema[],
    resolveType: (id: Identifier) => TypeSchema | undefined,
): void => {
    const populateFields = (fields: Record<string, Field> | undefined): void => {
        for (const field of Object.values(fields ?? {})) {
            if (isChoiceDeclarationField(field) || !field.reference) continue;
            field.reference.effectiveResource = expandAbstractTargets(field.reference.resource, resolveType);
        }
    };

    for (const schema of schemas) {
        if (!("fields" in schema)) continue;
        populateFields(schema.fields);
    }
};

///////////////////////////////////////////////////////////
// Generic Params

type GenericContribution =
    | { kind: "introduce"; fieldName: string; constraint: Identifier }
    | { kind: "passthrough"; fieldName: string; params: GenericParam[] };

const collectGenericContributions = (
    schema: SpecializationTypeSchema | NestedTypeSchema | ProfileNestedTypeSchema,
    resolveType: (id: Identifier) => TypeSchema | undefined,
): GenericContribution[] => {
    const contributions: GenericContribution[] = [];
    for (const [fieldName, field] of Object.entries(schema.fields ?? {})) {
        if (isChoiceDeclarationField(field) || !field.type) continue;
        const target = resolveType(field.type);
        if (!target) continue;
        if (isNestedTypeSchema(target) || isProfileNestedTypeSchema(target)) {
            const params = target.generic?.params;
            if (params?.length) contributions.push({ kind: "passthrough", fieldName, params });
        } else if (isSpecializationTypeSchema(target)) {
            const params = target.generic?.params;
            if (params?.length) {
                contributions.push({ kind: "passthrough", fieldName, params });
            } else if ((target.typeFamily?.resources?.length ?? 0) > 0) {
                contributions.push({ kind: "introduce", fieldName, constraint: field.type });
            }
        }
    }
    return contributions;
};

const samePath = (a: string[], b: string[]): boolean => a.length === b.length && a.every((s, i) => s === b[i]);
const leafOf = (path: string[]): string => path[path.length - 1] ?? "";

const renderGenericParams = (contributions: GenericContribution[]): GenericParam[] => {
    // Collect raw {path, constraint} pairs. Introduce contributions create single-segment paths
    // (the field name); passthrough contributions prepend the carrier field to each inherited
    // param's path. Dedup by leaf (last segment) — multiple fields with the same deepest origin
    // share one generic param, so callers narrow once and many fields update at once.
    type Raw = { path: string[]; constraint: Identifier };
    const raw: Raw[] = [];
    for (const c of contributions) {
        if (c.kind === "introduce") {
            const path = [c.fieldName];
            if (!raw.find((r) => leafOf(r.path) === leafOf(path))) {
                raw.push({ path, constraint: c.constraint });
            }
        } else {
            for (const np of c.params) {
                const path = [c.fieldName, ...np.path];
                if (!raw.find((r) => leafOf(r.path) === leafOf(path))) {
                    raw.push({ path, constraint: np.constraint });
                }
            }
        }
    }
    if (raw.length === 0) return [];
    // Single param → "T"; multiple → "T1", "T2", … positional names.
    return raw.map((r, i) => ({
        typeVar: raw.length === 1 ? "T" : `T${i + 1}`,
        constraint: r.constraint,
        path: r.path,
    }));
};

/** Populate `generic.params` on every specialization schema (top-level and nested).
 *  A schema becomes generic when one of its fields targets a type-family root
 *  (introduce) or a generic-bearing schema (passthrough). Param naming: single param
 *  → "T"; multiple → "T1", "T2", … positional. Each param keeps its `sourceField`
 *  (the deep field that originally introduced it) so passthrough args align across
 *  hops. Iterates to a fixpoint so order doesn't matter. */
const populateGeneric = (schemas: TypeSchema[], resolveType: (id: Identifier) => TypeSchema | undefined): void => {
    type Carrier = SpecializationTypeSchema | NestedTypeSchema | ProfileNestedTypeSchema;
    const carriers: Carrier[] = schemas.filter(
        (schema): schema is Carrier =>
            isSpecializationTypeSchema(schema) || isNestedTypeSchema(schema) || isProfileNestedTypeSchema(schema),
    );

    // Clear stale data — schemas may be mutated by a previous index build (replaceSchemas).
    for (const c of carriers) c.generic = undefined;

    const sameParams = (a: GenericParam[], b: GenericParam[]): boolean => {
        if (a.length !== b.length) return false;
        for (const [i, x] of a.entries()) {
            const y = b[i];
            if (!y || x.typeVar !== y.typeVar || !samePath(x.path, y.path) || x.constraint.url !== y.constraint.url)
                return false;
        }
        return true;
    };

    // Fixpoint: passthrough between schemas means processing order doesn't fully resolve in one pass.
    // Iterate until no changes; bounded by the total number of carriers as a safety cap.
    let changed = true;
    let iter = 0;
    while (changed && iter++ <= carriers.length) {
        changed = false;
        for (const c of carriers) {
            const newParams = renderGenericParams(collectGenericContributions(c, resolveType));
            const oldParams = c.generic?.params ?? [];
            if (sameParams(oldParams, newParams)) continue;
            c.generic = newParams.length > 0 ? { params: newParams } : undefined;
            changed = true;
        }
    }

    // Constraints are direct dependencies of each carrier, including standalone nested types.
    for (const schema of carriers) {
        const constraints = schema.generic?.params.map((param) => param.constraint);
        schema.dependencies = concatIdentifiers(schema.dependencies, constraints);
    }
};

///////////////////////////////////////////////////////////
// Type Schema Index

/** Overloaded `resolve` — passing a specific identifier kind narrows the return type. */
type ResolveFn = {
    (id: NestedIdentifier): NestedTypeSchema | undefined;
    (id: PrimitiveIdentifier): PrimitiveTypeSchema | undefined;
    (id: ComplexTypeIdentifier): ComplexTypeTypeSchema | undefined;
    (id: ResourceIdentifier): ResourceTypeSchema | undefined;
    (id: LogicalIdentifier): LogicalTypeSchema | undefined;
    (id: ValueSetIdentifier): ValueSetTypeSchema | undefined;
    (id: BindingIdentifier): BindingTypeSchema | undefined;
    (id: ProfileIdentifier): ProfileTypeSchema | undefined;
    (id: SnapshotProfileIdentifier): SnapshotProfileTypeSchema | undefined;
    (id: Identifier): TypeSchema | undefined;
};

/** Overloaded `resolveType` — same as ResolveFn plus the nested identifier overloads. */
type ResolveTypeFn = {
    (id: NestedIdentifier): NestedTypeSchema | undefined;
    (id: ProfileNestedIdentifier): ProfileNestedTypeSchema | undefined;
    (id: PrimitiveIdentifier): PrimitiveTypeSchema | undefined;
    (id: ComplexTypeIdentifier): ComplexTypeTypeSchema | undefined;
    (id: ResourceIdentifier): ResourceTypeSchema | undefined;
    (id: LogicalIdentifier): LogicalTypeSchema | undefined;
    (id: ValueSetIdentifier): ValueSetTypeSchema | undefined;
    (id: BindingIdentifier): BindingTypeSchema | undefined;
    (id: ProfileIdentifier): ProfileTypeSchema | undefined;
    (id: SnapshotProfileIdentifier): SnapshotProfileTypeSchema | undefined;
    (id: Identifier): TypeSchema | undefined;
};

export type TypeSchemaIndex = {
    _schemaIndex: Record<CanonicalUrl, Record<PkgName, TypeSchema>>;
    schemas: TypeSchema[];
    schemasByPackage: Record<PkgName, TypeSchema[]>;
    register?: Register;
    collectComplexTypes: () => ComplexTypeTypeSchema[];
    collectResources: () => ResourceTypeSchema[];
    collectLogicalModels: () => LogicalTypeSchema[];
    collectProfiles: () => ProfileTypeSchema[];
    collectSnapshotProfiles: () => SnapshotProfileTypeSchema[];
    resolve: ResolveFn;
    resolveType: ResolveTypeFn;
    reachableFrom: (roots: Identifier[]) => TypeSchema[];
    nestedTypesOf: (declaredIn: Identifier) => NestedTypeSchema[];
    profileNestedTypesOf: (profile: ProfileIdentifier) => ProfileNestedTypeSchema[];
    moduleDependencies: (schema: TypeSchema) => Identifier[];
    /** The `specialization` of a profile's nested copy: the specialization's nested type it constrains.
     *  Any other id is returned unchanged. Generated code has no declaration for a copy, so
     *  writers name and import its specialization; constraint lookups read the copy via `resolveType`. */
    specializationOf: (id: Identifier) => Identifier;
    resolveByUrl: (pkgName: PkgName, url: CanonicalUrl) => TypeSchema | undefined;
    /** Resolve a tree-shake root exactly; a missing `pkg.version` means any loaded version.
     *  Unlike `resolveByUrl` there is no cross-package fallback: a root that the named
     *  package neither owns nor reaches through its dependencies is an error. */
    resolveTreeShakeRoot: (pkg: { name: PkgName; version?: PkgVersion }, url: CanonicalUrl) => TypeSchema;
    tryHierarchy: (schema: TypeSchema) => TypeSchema[] | undefined;
    hierarchy: (schema: TypeSchema) => TypeSchema[];
    findLastSpecialization: (schema: TypeSchema) => TypeSchema;
    findLastSpecializationByIdentifier: (id: Identifier) => Identifier;
    isFamilyType: (id: Identifier) => boolean;
    referenceAllowedTypes: (reference: FieldReference) => Name[];
    flatProfile: (schema: ProfileTypeSchema) => ProfileTypeSchema;
    constrainedChoice: (
        pkgName: PkgName,
        baseTypeId: Identifier,
        sliceElements: string[],
    ) => ConstrainedChoiceInfo | undefined;
    sliceChoiceVariants: (
        pkgName: PkgName,
        baseTypeId: Identifier,
        sliceElements: string[],
        name: string,
    ) => string[] | undefined;
    isWithMetaField: (profile: ProfileTypeSchema | SnapshotProfileTypeSchema) => boolean;
    entityTree: () => EntityTree;
    exportTree: (filename: string) => Promise<void>;
    irReport: () => IrReport;
    replaceSchemas: (schemas: TypeSchema[]) => TypeSchemaIndex;
};

type EntityTree = Record<PkgName, Record<Identifier["kind"], Record<CanonicalUrl, object>>>;

const choiceInstances = (fields: Record<string, Field>, declName: string): [string, ChoiceFieldInstance][] =>
    Object.entries(fields).filter(
        (e): e is [string, ChoiceFieldInstance] => isChoiceInstanceField(e[1]) && e[1].choiceOf === declName,
    );

/** Every variant name known for a choice group: the base declaration's choices,
 *  the (merged) declaration's choices, and any declared instances. */
const choiceUniverse = (
    fields: Record<string, Field>,
    baseFields: Record<string, Field>,
    declName: string,
    declField: ChoiceFieldDeclaration,
): string[] => {
    const baseDecl = baseFields[declName];
    const baseChoices = isChoiceDeclarationField(baseDecl) ? baseDecl.choices : [];
    return [
        ...new Set([...baseChoices, ...declField.choices, ...choiceInstances(fields, declName).map(([name]) => name)]),
    ];
};

/** Variant names a schema positively declares for a choice group: the restated
 *  declaration's choices plus non-excluded instances. */
const declaredChoiceVariants = (fields: Record<string, Field>, declName: string): string[] => {
    const declaration = fields[declName];
    const fromDeclaration = isChoiceDeclarationField(declaration) && !declaration.excluded ? declaration.choices : [];
    const fromInstances = choiceInstances(fields, declName)
        .filter(([, field]) => !field.excluded)
        .map(([name]) => name);
    return [...new Set([...fromDeclaration, ...fromInstances])];
};

/** Fold every profile's choice constraints over the base declaration's permitted set,
 *  base-to-leaf, warning when a profile declares variants an ancestor already prohibited. */
const resolvePermittedChoiceVariants = (
    universe: string[],
    baseDeclaration: Field | undefined,
    constraintSchemas: TypeSchema[],
    declName: string,
    logger?: CodegenLog,
): Set<string> => {
    let permitted = new Set(isChoiceDeclarationField(baseDeclaration) ? baseDeclaration.choices : universe);
    for (const schema of constraintSchemas.slice().reverse()) {
        const fields = (schema as SpecializationTypeSchema).fields;
        if (!fields) continue;
        const reintroduced = declaredChoiceVariants(fields, declName).filter((name) => !permitted.has(name));
        if (reintroduced.length > 0)
            logger?.dryWarn(
                "#nonMonotonicChoice",
                `Profile '${schema.identifier.name}' declares choice variant(s) ${reintroduced.join(", ")} of '${declName}' that an ancestor prohibits; they stay prohibited`,
            );
        permitted = applyChoiceConstraints(permitted, fields, declName);
    }
    return permitted;
};

/** Apply one profile schema's choice constraints to the permitted variant set.
 *  A restated declaration narrows to its choices; instances declared without the
 *  declaration narrow to the instance names; an excluded instance removes its
 *  variant. Everything intersects, so resolution stays monotonic base-to-leaf. */
const applyChoiceConstraints = (
    permitted: Set<string>,
    fields: Record<string, Field>,
    declName: string,
): Set<string> => {
    const result = new Set(permitted);
    const instances = choiceInstances(fields, declName);
    for (const [name, field] of instances) {
        if (field.excluded) result.delete(name);
    }

    const declaration = fields[declName];
    if (isChoiceDeclarationField(declaration)) {
        if (declaration.excluded) return new Set();
        const declared = new Set(declaration.choices);
        return new Set([...result].filter((name) => declared.has(name)));
    }

    const declared = instances.filter(([, field]) => !field.excluded).map(([name]) => name);
    if (declared.length === 0) return result;
    const declaredSet = new Set(declared);
    return new Set([...result].filter((name) => declaredSet.has(name)));
};

export const mkTypeSchemaIndex = (
    schemas: TypeSchema[],
    {
        register,
        logger,
        irReport = {},
    }: {
        register?: Register;
        logger?: CodegenLog;
        irReport?: IrReport;
    },
): TypeSchemaIndex => {
    const index: Record<CanonicalUrl, Record<PkgName, TypeSchema>> = {};
    const snapshotIndex: Record<CanonicalUrl, Record<PkgName, SnapshotProfileTypeSchema>> = {};
    const append = (schema: TypeSchema) => {
        const url = schema.identifier.url;
        const pkg = schema.identifier.package;
        if (!index[url]) index[url] = {};

        if (index[url][pkg] && pkg !== "shared") {
            const r1 = JSON.stringify(schema.identifier, undefined, 2);
            const r2 = JSON.stringify(index[url][pkg]?.identifier, undefined, 2);
            if (r1 !== r2) throw new Error(`Duplicate schema: ${r1} and ${r2}`);
            throw new Error(`Duplicate schema: ${url} (${pkg})`);
        }
        index[url][pkg] = schema;
    };
    for (const schema of schemas) {
        append(schema);
    }

    const resolve = ((id: Identifier): TypeSchema | undefined => {
        if (isSnapshotProfileIdentifier(id)) return snapshotIndex[id.url]?.[id.package];
        return index[id.url]?.[id.package];
    }) as ResolveFn;
    const resolveType = ((id: Identifier): TypeSchema | undefined => {
        if (isSnapshotProfileIdentifier(id)) return snapshotIndex[id.url]?.[id.package];
        return index[id.url]?.[id.package];
    }) as ResolveTypeFn;

    populateTypeFamily(schemas);
    populateEffectiveReferences(schemas, resolveType);
    populateGeneric(schemas, resolveType);
    /** Strict lookup: the package itself, then its dependency closure (nearest first). */
    const resolveInClosure = (pkgName: PkgName, url: CanonicalUrl): TypeSchema | undefined => {
        const resolution = register?.resolutionTree()[pkgName]?.[url]?.[0];
        if (resolution) return index[url]?.[resolution.pkg.name];
        return index[url]?.[pkgName];
    };

    /** Lenient escape hatch for writer lookups whose package metadata misses a dependency
     *  edge (e.g. R5 core profiles using extensions from hl7.fhir.uv.extensions.r5):
     *  takes whichever loaded package provides the canonical first. */
    const anyPackageFallback = (pkgName: PkgName, url: CanonicalUrl): TypeSchema | undefined => {
        logger?.dryWarn(`Type '${url}' not found in '${pkgName}'`);
        const anyPkg = Object.keys(index[url] ?? {})[0];
        if (!anyPkg) return undefined;
        logger?.dryWarn(`Type '${url}' fallback to package ${anyPkg}`);
        return index[url]?.[anyPkg];
    };

    const resolveByUrl = (pkgName: PkgName, url: CanonicalUrl): TypeSchema | undefined =>
        resolveInClosure(pkgName, url) ?? anyPackageFallback(pkgName, url);

    const resolveTreeShakeRoot = (pkg: { name: PkgName; version?: PkgVersion }, url: CanonicalUrl): TypeSchema => {
        const { name, version } = pkg;
        // A version is an assertion, not a selector: the index holds one version per name.
        const versionMatches =
            !version || !register || register.resolver[packageMetaToFhir({ name, version })] !== undefined;
        const schema = versionMatches ? resolveInClosure(name, url) : undefined;
        if (schema) return schema;
        const owners = Object.keys(index[url] ?? {});
        const pkgKey = version ? packageMetaToFhir({ name, version }) : name;
        throw new Error(
            `Tree-shake root '${url}' does not resolve in package '${pkgKey}'. ` +
                (owners.length > 0
                    ? `It is provided by: ${owners.join(", ")}. Package keys are names, optionally 'name#version'.`
                    : "No loaded package provides this canonical URL."),
        );
    };

    const tryHierarchy = (schema: TypeSchema): TypeSchema[] | undefined => {
        const res: TypeSchema[] = [];
        let cur: TypeSchema | undefined = schema;
        while (cur) {
            res.push(cur);
            const base: Identifier | undefined = (cur as SpecializationTypeSchema).base;
            if (base === undefined) break;
            const resolved: TypeSchema | undefined = resolve(base);
            if (!resolved) {
                logger?.warn(
                    "#resolveBase",
                    `Failed to resolve base type: ${res.map((e) => `${e.identifier.url} (${e.identifier.kind})`).join(", ")}`,
                );
                return undefined;
            }
            cur = resolved;
        }
        return res;
    };

    const hierarchy = (schema: TypeSchema): TypeSchema[] => {
        const genealogy = tryHierarchy(schema);
        if (genealogy === undefined) {
            throw new Error(`Failed to resolve base type: ${schema.identifier.url} (${schema.identifier.kind})`);
        }
        return genealogy;
    };

    const findLastSpecialization = (schema: TypeSchema): TypeSchema => {
        const nonConstraintSchema = hierarchy(schema).find(
            (s) => !isProfileTypeSchema(s) && !isSnapshotProfileTypeSchema(s) && !isProfileNestedTypeSchema(s),
        );
        if (!nonConstraintSchema) {
            throw new Error(`No non-constraint schema found in hierarchy for: ${schema.identifier.name}`);
        }
        return nonConstraintSchema;
    };

    const findLastSpecializationByIdentifier = (id: Identifier): Identifier => {
        const resolved = resolveType(id);
        if (!resolved) return id;
        if (isProfileNestedTypeSchema(resolved)) return resolved.specialization;
        if (isNestedTypeSchema(resolved)) return resolved.identifier;
        return findLastSpecialization(resolved).identifier;
    };

    /** True when `id` resolves to a family root — a specialization with concrete
     *  resource descendants (e.g. Resource, DomainResource), where a reference
     *  target admits any member of the family. */
    const isFamilyType = (id: Identifier): boolean => {
        const schema = resolveType(id);
        if (!schema || !("typeFamily" in schema)) return false;
        return (schema.typeFamily?.resources?.length ?? 0) > 0;
    };

    /** Every resourceType a referent of this field may carry. Falls back to expanding on
     *  demand for a reference this index has not populated — one read from a file, say. */
    const referenceAllowedTypes = (reference: FieldReference): Name[] => {
        const targets = reference.effectiveResource ?? expandAbstractTargets(reference.resource, resolveType);
        return [...new Set(targets.map((target) => target.name))];
    };

    /** Resolve the permitted choice variants monotonically through the profile hierarchy.
     *  Each profile's constraints (restated declaration, declared instances, exclusions)
     *  intersect with the inherited permitted set, so a child profile can never
     *  reintroduce a variant an ancestor prohibited. Declarations the chain constrains
     *  only via instances are materialized from the base when something is prohibited. */
    const narrowMergedChoiceDeclarations = (
        mergedFields: Record<string, Field>,
        constraintSchemas: TypeSchema[],
        baseFields: Record<string, Field> = {},
    ): Record<string, Field> => {
        const result = { ...mergedFields };
        const declNames = new Set([...Object.keys(result), ...Object.keys(baseFields)]);

        for (const declName of declNames) {
            const declField = result[declName] ?? baseFields[declName];
            if (!isChoiceDeclarationField(declField)) continue;
            const restated = result[declName] !== undefined;
            if (!restated && choiceInstances(result, declName).length === 0) continue;

            const universe = choiceUniverse(result, baseFields, declName, declField);
            const permitted = resolvePermittedChoiceVariants(
                universe,
                baseFields[declName],
                constraintSchemas,
                declName,
                logger,
            );

            const prohibited = universe.filter((name) => !permitted.has(name));
            if (!restated && prohibited.length === 0) continue;
            result[declName] = {
                ...declField,
                choices: universe.filter((name) => permitted.has(name)),
                ...(prohibited.length > 0 ? { prohibited } : {}),
            };
        }

        return result;
    };

    const flatProfile = (schema: ProfileTypeSchema): ProfileTypeSchema => {
        const hierarchySchemas = hierarchy(schema);
        const constraintSchemas = hierarchySchemas.filter((s) => s.identifier.kind === "profile");
        const nonConstraintSchema = hierarchySchemas.find((s) => s.identifier.kind !== "profile");

        if (!nonConstraintSchema)
            throw new Error(`No non-constraint schema found in hierarchy for ${schema.identifier.name}`);

        const mergedFields = {} as Record<string, Field>;
        const mergedSlicing = {} as Record<string, FieldSlicing>;
        for (const anySchema of constraintSchemas.slice().reverse()) {
            const schema = anySchema as SpecializationTypeSchema;
            // Leaf-most slicing wins per field, mirroring the field merge below.
            if (schema.slicing) Object.assign(mergedSlicing, schema.slicing);
            if (!schema.fields) continue;

            for (const [fieldName, fieldConstraints] of Object.entries(schema.fields)) {
                const merged: Field = mergedFields[fieldName]
                    ? { ...mergedFields[fieldName], ...fieldConstraints }
                    : { ...fieldConstraints };
                // Profile-explicit relaxation: differential lowered min to 0
                // → the field is no longer required even if a base ancestor
                // (or earlier profile in the chain) declared it so. Without
                // this, validate() would emit validateRequired() for a field
                // the leaf profile intentionally relaxed.
                if ("min" in fieldConstraints && fieldConstraints.min === 0) {
                    (merged as { required?: boolean }).required = false;
                }
                mergedFields[fieldName] = merged;
            }
        }

        const narrowedFields = narrowMergedChoiceDeclarations(
            mergedFields,
            constraintSchemas,
            (nonConstraintSchema as SpecializationTypeSchema).fields,
        );

        const dependencies = Object.values(
            Object.fromEntries(
                constraintSchemas
                    .flatMap((s) => (s as SpecializationTypeSchema).dependencies ?? [])
                    .map((dep) => [dep.url, dep]),
            ),
        );

        const mergedExtensions = Object.values(
            [...constraintSchemas.filter(isProfileTypeSchema)]
                .reverse()
                .flatMap((s) => s.extensions ?? [])
                .reduce<Record<string, ProfileExtension>>((acc, ext) => {
                    const key = `${ext.path}|${ext.name}`;
                    // Prefer entries with a full canonical URL over short names
                    if (!acc[key] || ext.url?.includes("/")) acc[key] = ext;
                    return acc;
                }, {}),
        );

        return {
            ...schema,
            base: nonConstraintSchema.identifier,
            fields: narrowedFields,
            slicing: Object.keys(mergedSlicing).length > 0 ? mergedSlicing : undefined,
            dependencies: dependencies,
            extensions: mergedExtensions.length > 0 ? mergedExtensions : undefined,
        };
    };

    const buildProfileSnapshot = (schema: ProfileTypeSchema): SnapshotProfileTypeSchema => {
        const flat = flatProfile(schema);
        const flatFields = flat.fields ?? {};

        // Inherited-required collection: top-level required fields on the base
        // resource that the profile chain never re-states. Listed separately
        // from `fields` so this fix only adds validateRequired() calls without
        // pulling unrelated base metadata (e.g. unused value[x] variants) into
        // the snapshot — which would otherwise expand profile getters/setters.
        const hierarchySchemas = hierarchy(schema);
        const nonConstraintSchema = hierarchySchemas.find((s) => s.identifier.kind !== "profile") as
            | SpecializationTypeSchema
            | undefined;
        const inheritedRequiredFields: string[] = [];
        if (nonConstraintSchema?.fields) {
            for (const [name, baseField] of Object.entries(nonConstraintSchema.fields)) {
                if (!baseField.required) continue;
                // Choice declarations (e.g. `value[x]`) are required via the
                // declaration, not a real property — validateRequired() would
                // check a key that never exists in FHIR JSON. The correct
                // validateChoiceRequired() handling is deferred to the per-type
                // validator redesign (#169); until then, skip rather than emit
                // a check that can only misfire.
                if (isChoiceDeclarationField(baseField)) continue;
                const flat = flatFields[name] as { required?: boolean; min?: number } | undefined;
                // Profile explicitly relaxed the field via differential min:0 →
                // skip (regular validate emission also skips it because flatField
                // .required was reset to false in flatProfile).
                if (flat?.min === 0) continue;
                // Profile (or any ancestor in the chain) restated the field with
                // required:true → already emitted by the regular field loop.
                if (flat?.required) continue;
                // Either the profile leaves the field untouched, or the FHIRSchema
                // snapshot expansion inlined the inherited element with required
                // unset / false despite the base requiring it. Either way the
                // emitter needs an explicit validateRequired() call.
                inheritedRequiredFields.push(name);
            }
        }

        return {
            identifier: snapshotIdentifier(flat.identifier),
            base: flat.base,
            description: flat.description,
            fields: flatFields,
            slicing: flat.slicing,
            inheritedRequiredFields: inheritedRequiredFields.length > 0 ? inheritedRequiredFields : undefined,
            extensions: flat.extensions,
            dependencies: flat.dependencies,
        };
    };

    for (const schema of schemas) {
        if (!isProfileTypeSchema(schema)) continue;
        // Skip profiles whose hierarchy is incomplete — no resolvable base, or no
        // non-profile root (e.g. constraint-on-constraint with nothing underneath).
        // flatProfile would throw on these; direct callers still see the original exception.
        const hier = tryHierarchy(schema);
        if (!hier?.some((s) => !isProfileTypeSchema(s) && !isSnapshotProfileTypeSchema(s))) continue;
        const snap = buildProfileSnapshot(schema);
        const byPkg = (snapshotIndex[snap.identifier.url] ??= {});
        byPkg[snap.identifier.package] = snap;
    }

    const collectSnapshotProfiles = (): SnapshotProfileTypeSchema[] =>
        Object.values(snapshotIndex).flatMap((byPkg) => Object.values(byPkg));

    const constrainedChoice = (
        pkgName: PkgName,
        baseTypeId: Identifier,
        sliceElements: string[],
    ): ConstrainedChoiceInfo | undefined => {
        const baseSchema = resolveByUrl(pkgName, baseTypeId.url as CanonicalUrl);
        if (!baseSchema || !("fields" in baseSchema) || !baseSchema.fields) return undefined;
        for (const [fieldName, field] of Object.entries(baseSchema.fields)) {
            if (!isChoiceDeclarationField(field)) continue;
            const matchingVariants = field.choices.filter((c) => sliceElements.includes(c));
            if (matchingVariants.length !== 1) continue;
            const variantName = matchingVariants[0] as string;
            const variantField = baseSchema.fields[variantName];
            if (!variantField || !isChoiceInstanceField(variantField)) continue;
            return {
                choiceBase: fieldName,
                variant: variantName,
                variantType: variantField.type,
                allChoiceNames: field.choices,
            };
        }
        return undefined;
    };

    /** The choice variants a slice may carry for the choice declaration `name`
     *  (e.g. `value` inside a sliced `component`): the variants the slice narrows
     *  to, or every variant of the declaration when the slice narrows none.
     *  Returns undefined when `name` is not a choice declaration — a plain field. */
    const sliceChoiceVariants = (
        pkgName: PkgName,
        baseTypeId: Identifier,
        sliceElements: string[],
        name: string,
    ): string[] | undefined => {
        const baseSchema = resolveByUrl(pkgName, baseTypeId.url as CanonicalUrl);
        if (!baseSchema || !("fields" in baseSchema) || !baseSchema.fields) return undefined;
        const field = baseSchema.fields[name];
        if (!field || !isChoiceDeclarationField(field)) return undefined;
        const narrowed = field.choices.filter((c) => sliceElements.includes(c));
        return narrowed.length > 0 ? narrowed : field.choices;
    };

    const isWithMetaField = (profile: ProfileTypeSchema | SnapshotProfileTypeSchema): boolean => {
        const genealogy = tryHierarchy(profile);
        if (!genealogy) return false;
        return genealogy.filter(isSpecializationTypeSchema).some((schema) => {
            return schema.fields?.meta !== undefined;
        });
    };

    const entityTree = () => {
        const tree: EntityTree = {};
        for (const [pkgId, shemas] of Object.entries(groupByPackages(schemas))) {
            tree[pkgId] = {
                "primitive-type": {},
                "complex-type": {},
                resource: {},
                "value-set": {},
                nested: {},
                "profile-nested": {},
                binding: {},
                profile: {},
                "profile-snapshot": {},
                logical: {},
            };
            for (const schema of shemas) {
                tree[pkgId][schema.identifier.kind][schema.identifier.url] = {};
            }
        }
        return tree;
    };

    const exportTree = async (filename: string) => {
        const tree = entityTree();
        const raw = filename.endsWith(".yaml") ? YAML.stringify(tree) : JSON.stringify(tree, undefined, 2);
        await afs.mkdir(Path.dirname(filename), { recursive: true });
        await afs.writeFile(filename, raw);
    };

    const declaredInKey = (id: Identifier) => JSON.stringify([id.package, id.url]);
    const nestedByDeclaredIn: Record<string, NestedTypeSchema[]> = {};
    const profileNestedByDeclaredIn: Record<string, ProfileNestedTypeSchema[]> = {};
    for (const schema of schemas) {
        if (isNestedTypeSchema(schema)) (nestedByDeclaredIn[declaredInKey(schema.declaredIn)] ??= []).push(schema);
        else if (isProfileNestedTypeSchema(schema))
            (profileNestedByDeclaredIn[declaredInKey(schema.declaredIn)] ??= []).push(schema);
    }
    const byUrl = (a: { identifier: Identifier }, b: { identifier: Identifier }) =>
        a.identifier.url.localeCompare(b.identifier.url);
    for (const nodes of Object.values(nestedByDeclaredIn)) nodes.sort(byUrl);
    for (const nodes of Object.values(profileNestedByDeclaredIn)) nodes.sort(byUrl);
    const nestedTypesOf = (declaredIn: Identifier): NestedTypeSchema[] => [
        ...(nestedByDeclaredIn[declaredInKey(declaredIn)] ?? []),
    ];
    const profileNestedTypesOf = (profile: ProfileIdentifier): ProfileNestedTypeSchema[] => [
        ...(profileNestedByDeclaredIn[declaredInKey(profile)] ?? []),
    ];
    const moduleDependencies = (schema: TypeSchema): Identifier[] =>
        concatIdentifiers(
            "dependencies" in schema ? schema.dependencies : undefined,
            ...nestedTypesOf(schema.identifier).map((nested) => nested.dependencies),
        ) ?? [];

    return {
        _schemaIndex: index,
        schemas,
        schemasByPackage: groupByPackages(schemas),
        register,
        collectComplexTypes: () => schemas.filter(isComplexTypeTypeSchema),
        collectResources: () => schemas.filter(isResourceTypeSchema),
        collectLogicalModels: () => schemas.filter(isLogicalTypeSchema),
        collectProfiles: () => schemas.filter(isProfileTypeSchema),
        collectSnapshotProfiles,
        resolve,
        resolveType,
        nestedTypesOf,
        profileNestedTypesOf,
        reachableFrom: (roots) => {
            const seen = new Set<string>();
            const reached: TypeSchema[] = [];
            const pending = [...roots];
            for (const id of pending) {
                const key = JSON.stringify([id.package, id.kind, id.url]);
                if (seen.has(key)) continue;
                seen.add(key);
                const schema = resolve(id);
                if (!schema) throw new Error(`Schema not found: ${key}`);
                reached.push(schema);
                // A binding is a leaf: tree shaking keeps it but not its value set.
                if ("dependencies" in schema && !isBindingSchema(schema)) pending.push(...(schema.dependencies ?? []));
            }
            return reached;
        },
        moduleDependencies,
        specializationOf: (id) => {
            const schema = resolveType(id);
            return isProfileNestedTypeSchema(schema) ? schema.specialization : id;
        },
        resolveByUrl,
        resolveTreeShakeRoot,
        tryHierarchy,
        hierarchy,
        findLastSpecialization,
        findLastSpecializationByIdentifier,
        isFamilyType,
        referenceAllowedTypes,
        flatProfile,
        constrainedChoice,
        sliceChoiceVariants,
        isWithMetaField,
        entityTree,
        exportTree,
        irReport: () => irReport,
        replaceSchemas: (newSchemas) => mkTypeSchemaIndex(newSchemas, { register, logger, irReport: { ...irReport } }),
    };
};

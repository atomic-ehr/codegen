import {
    type ConstrainedChoiceInfo,
    type FieldSlicing,
    isChoiceDeclarationField,
    isNotChoiceDeclarationField,
    isPrimitiveIdentifier,
    isTypeDiscriminated,
    type RegularField,
    type SnapshotProfileTypeSchema,
    type TypeIdentifier,
} from "@root/typeschema/types";
import type { TypeSchemaIndex } from "@root/typeschema/utils";
import { uppercaseFirstLetter } from "../utils";
import {
    tsFieldName,
    tsProfileClassName,
    tsResourceName,
    tsSliceFlatAllTypeName,
    tsSliceFlatTypeName,
    tsSliceStaticName,
    tsSliceTypeBaseName,
} from "./name";
import { tsGet, tsTypeFromIdentifier } from "./utils";
import type { TypeScript } from "./writer";

export const sliceAccessorBaseName = (
    candidates: readonly string[],
    recommended: string,
    fieldNames: readonly string[],
    reservedNames: ReadonlySet<string> = new Set(),
): string => {
    const reserved = new Set([...fieldNames.map((name) => uppercaseFirstLetter(name)), ...reservedNames]);
    if (!reserved.has(recommended)) return recommended;
    const free = candidates.find((candidate) => !reserved.has(candidate));
    if (free) return free;
    let suffix = 2;
    while (reserved.has(`${recommended}_${suffix}`)) suffix += 1;
    return `${recommended}_${suffix}`;
};

type SliceNameRequest = { key: string; preferred: string; candidates: readonly string[] };

const sliceKey = (fieldName: string, sliceName: string): string => `${fieldName}:${sliceName}`;

/**
 * Give every slice of a profile its own name, keyed by `sliceKey`. A preferred name that only one
 * slice asks for is kept; the remaining slices choose in key order, so the result does not depend
 * on the order in which the slices are declared.
 */
const resolveSliceNames = (
    requests: SliceNameRequest[],
    fieldNames: readonly string[] = [],
    reservedNames: readonly string[] = [],
): Record<string, string> => {
    // Slice names may hold characters such as "/" that no earlier normalization replaces.
    const toIdentifier = (name: string) => name.replace(/[^\p{ID_Continue}$]/gu, "_");
    const sorted = requests
        .map(({ key, preferred, candidates }) => ({
            key,
            preferred: toIdentifier(preferred),
            candidates: candidates.map(toIdentifier),
        }))
        .sort((left, right) => (left.key < right.key ? -1 : 1));
    const preferredNames = sorted.map(({ preferred }) => preferred);
    const isShared = (name: string) => preferredNames.indexOf(name) !== preferredNames.lastIndexOf(name);
    const reserved = new Set([...fieldNames.map(uppercaseFirstLetter), ...reservedNames]);
    const kept = sorted.filter(({ preferred }) => !isShared(preferred) && !reserved.has(preferred));
    const contested = sorted.filter((request) => !kept.includes(request));

    const names: Record<string, string> = {};
    for (const { key, preferred, candidates } of [...kept, ...contested]) {
        const name = sliceAccessorBaseName(candidates, preferred, [], reserved);
        reserved.add(name);
        names[key] = name;
    }
    return names;
};

/** Collect choice declaration field names from a base type schema */
const collectChoiceBaseNames = (tsIndex: TypeSchemaIndex, typeId: TypeIdentifier): Set<string> => {
    const names = new Set<string>();
    const schema = tsIndex.resolveType(typeId);
    if (schema && "fields" in schema && schema.fields) {
        for (const [name, f] of Object.entries(schema.fields)) {
            if (isChoiceDeclarationField(f)) names.add(name);
        }
    }
    return names;
};

/** Extract resource type name from a type-discriminator match (e.g. {"resource":{"resourceType":"Patient"}} → "Patient") */
export const extractResourceTypeFromMatch = (match: Record<string, unknown>): string | undefined => {
    for (const value of Object.values(match)) {
        if (typeof value !== "object" || value === null) continue;
        const obj = value as Record<string, unknown>;
        if (typeof obj.resourceType === "string") return obj.resourceType;
        const nested = extractResourceTypeFromMatch(obj);
        if (nested) return nested;
    }
    return undefined;
};

export const collectTypesFromSlices = (
    tsIndex: TypeSchemaIndex,
    snapshot: SnapshotProfileTypeSchema,
    addType: (typeId: TypeIdentifier) => void,
) => {
    const pkgName = snapshot.identifier.package;
    for (const [fieldName, fieldSlicing] of Object.entries(snapshot.slicing ?? {})) {
        const field = snapshot.fields[fieldName];
        if (!isNotChoiceDeclarationField(field) || !fieldSlicing.slices || !field.type) continue;
        const isTypeDisc = isTypeDiscriminated(fieldSlicing);
        for (const slice of Object.values(fieldSlicing.slices)) {
            if (Object.keys(slice.match ?? {}).length > 0) {
                addType(field.type);
                const cc = slice.elements ? tsIndex.constrainedChoice(pkgName, field.type, slice.elements) : undefined;
                if (cc) addType(cc.variantType);
                // For type discriminator slices, also import the matched resource type
                if (isTypeDisc && slice.match) {
                    const resourceTypeName = extractResourceTypeFromMatch(slice.match);
                    if (resourceTypeName) {
                        const resourceSchema = tsIndex.schemas.find(
                            (s) => s.identifier.name === resourceTypeName && s.identifier.kind === "resource",
                        );
                        if (resourceSchema) addType(resourceSchema.identifier);
                    }
                }
            }
        }
    }
};

/**
 * Returns names of required slices that can be auto-populated with just the discriminator match.
 * Slices are excluded (need user-provided data) when:
 * - They have required fields beyond the match keys (e.g. BP component.valueQuantity)
 * - The field uses a type discriminator (e.g. Bundle entry.resource) — the stub only sets
 *   resourceType, the user must provide the actual typed resource
 */
export const collectRequiredSliceNames = (
    field: RegularField,
    fieldSlicing: FieldSlicing | undefined,
): string[] | undefined => {
    if (!field.array || !fieldSlicing?.slices) return undefined;
    if (isTypeDiscriminated(fieldSlicing)) return undefined;
    const names = Object.entries(fieldSlicing.slices)
        .filter(([_, s]) => {
            if (s.min === undefined || s.min < 1 || !s.match || Object.keys(s.match).length === 0) return false;
            const matchKeys = new Set(Object.keys(s.match));
            const requiredBeyondMatch = (s.required ?? []).filter((name) => !matchKeys.has(name));
            return requiredBeyondMatch.length === 0;
        })
        .map(([name]) => name);
    return names.length > 0 ? names : undefined;
};

export type SliceDef = {
    fieldName: string;
    baseType: string;
    /** Base type parameterized with the matched resource type (e.g. "BundleEntry<Patient>") */
    typedBaseType: string;
    sliceName: string;
    /** Collision-free base name from nameCandidates.recommended (e.g. "VSCat", "SystolicBP") */
    baseName: string;
    /** Collision-free name of the static field that holds the slice's match */
    staticName: string;
    /** Collision-free part of the slice's type names, see `tsSliceTypeBaseName` */
    typeBaseName: string;
    match: Record<string, unknown>;
    /** Required fields, already filtered (match keys and polymorphic base names removed) */
    required: string[];
    excluded: string[];
    array: boolean;
    constrainedChoice: ConstrainedChoiceInfo | undefined;
    /** True when the slice uses a type discriminator (match by resourceType) */
    typeDiscriminator: boolean;
    /** Max cardinality of the slice. 0 or undefined = unbounded ("*"), positive = exact limit. */
    max: number;
};

/** `accessorNames` are the base names of the field accessors the class declares besides its slices. */
export const collectSliceDefs = (
    tsIndex: TypeSchemaIndex,
    snapshot: SnapshotProfileTypeSchema,
    accessorNames: readonly string[],
): SliceDef[] => {
    const sliceDefs = Object.entries(snapshot.slicing ?? {}).flatMap(([fieldName, fieldSlicing]) => {
        const field = snapshot.fields[fieldName];
        if (!isNotChoiceDeclarationField(field) || !fieldSlicing.slices || !field.type) return [];
        const baseType = tsTypeFromIdentifier(field.type);
        const pkgName = snapshot.identifier.package;
        const choiceBaseNames = collectChoiceBaseNames(tsIndex, field.type);
        const isTypeDisc = isTypeDiscriminated(fieldSlicing);
        return Object.entries(fieldSlicing.slices)
            .filter(([_, slice]) => Object.keys(slice.match ?? {}).length > 0)
            .map(([sliceName, slice]) => {
                const matchFields = Object.keys(slice.match ?? {});
                const required = (slice.required ?? []).filter(
                    (name) => !matchFields.includes(name) && !choiceBaseNames.has(name),
                );
                const cc = slice.elements ? tsIndex.constrainedChoice(pkgName, field.type, slice.elements) : undefined;
                // Skip flattening for primitive types — can't intersect object with boolean/string/etc.
                const constrainedChoice = cc && !isPrimitiveIdentifier(cc.variantType) ? cc : undefined;
                const resourceType = isTypeDisc ? extractResourceTypeFromMatch(slice.match ?? {}) : undefined;
                const typedBaseType = resourceType ? `${baseType}<${resourceType}>` : baseType;
                return {
                    fieldName,
                    baseType,
                    typedBaseType,
                    sliceName,
                    nameCandidates: slice.nameCandidates,
                    match: slice.match ?? {},
                    required,
                    excluded: slice.excluded ?? [],
                    array: Boolean(field.array),
                    constrainedChoice,
                    typeDiscriminator: isTypeDisc,
                    max: slice.max ?? 0,
                };
            });
    });

    const extensionNames = (snapshot.extensions ?? [])
        .filter((ext) => ext.url)
        .map((ext) => ext.nameCandidates.recommended);
    const baseNames = resolveSliceNames(
        sliceDefs.map(({ fieldName, sliceName, nameCandidates }) => ({
            key: sliceKey(fieldName, sliceName),
            preferred: nameCandidates.recommended,
            candidates: nameCandidates.candidates,
        })),
        Object.keys(snapshot.fields),
        [...accessorNames, ...extensionNames],
    );
    const named = sliceDefs.map(({ nameCandidates: _, ...sliceDef }) => {
        const key = sliceKey(sliceDef.fieldName, sliceDef.sliceName);
        return { ...sliceDef, key, baseName: baseNames[key] as string };
    });
    const staticNames = resolveSliceNames(
        named.map(({ key, sliceName, baseName }) => ({
            key,
            preferred: tsSliceStaticName(sliceName),
            candidates: [baseName],
        })),
    );
    const typeBaseNames = resolveSliceNames(
        named.map(({ key, fieldName, sliceName, baseName }) => ({
            key,
            preferred: tsSliceTypeBaseName(fieldName, sliceName),
            candidates: [tsSliceTypeBaseName(fieldName, baseName)],
        })),
    );
    return named.map(({ key, ...sliceDef }) => ({
        ...sliceDef,
        staticName: `${staticNames[key]}SliceMatch`,
        typeBaseName: typeBaseNames[key] as string,
    }));
};

export const generateSliceSetters = (
    w: TypeScript,
    tsIndex: TypeSchemaIndex,
    sliceDefs: SliceDef[],
    snapshot: SnapshotProfileTypeSchema,
) => {
    const profileClassName = tsProfileClassName(tsIndex, snapshot);
    const tsProfileName = tsResourceName(snapshot.identifier);
    for (const sliceDef of sliceDefs) {
        const baseName = sliceDef.baseName;
        const methodName = `set${baseName}`;
        const inputTypeName = tsSliceFlatTypeName(tsProfileName, sliceDef.typeBaseName);
        const matchRef = `${profileClassName}.${sliceDef.staticName}`;
        const tsField = tsFieldName(sliceDef.fieldName);
        const fieldAccess = tsGet("this.resource", tsField);
        const baseType = sliceDef.typedBaseType;
        const isUnbounded = sliceDef.array && (sliceDef.max === 0 || sliceDef.max === undefined);

        if (isUnbounded) {
            // Unbounded slice: accept an array of items
            const unionType = `(${inputTypeName} | ${baseType})[]`;
            const paramSignature = `(input: ${unionType}): this`;
            w.curlyBlock(["public", methodName, paramSignature], () => {
                w.line(`const match = ${matchRef}`);
                w.line(`const arr = ${fieldAccess} ??= []`);
                if (sliceDef.constrainedChoice) {
                    const cc = sliceDef.constrainedChoice;
                    w.line(
                        `const values = input.map(item => matchesValue(item, match) ? item as ${baseType} : applySliceMatch<${baseType}>(wrapSliceChoice<${baseType}>(item, ${JSON.stringify(cc.variant)}), match))`,
                    );
                } else {
                    w.line(
                        `const values = input.map(item => matchesValue(item, match) ? item as ${baseType} : applySliceMatch<${baseType}>(item, match))`,
                    );
                }
                w.line("setArraySliceAll(arr, match, values)");
                w.line("return this");
            });
        } else {
            // Single-element slice (max: 1): keep existing behavior
            const inputOptional = sliceDef.required.length === 0;
            const unionType = `${inputTypeName} | ${baseType}`;
            const paramSignature = inputOptional ? `(input?: ${unionType}): this` : `(input: ${unionType}): this`;
            w.curlyBlock(["public", methodName, paramSignature], () => {
                w.line(`const match = ${matchRef}`);
                w.curlyBlock(["if", "(input && matchesValue(input, match))"], () => {
                    if (sliceDef.array) {
                        w.line(`setArraySlice(${fieldAccess} ??= [], match, input as ${baseType})`);
                    } else {
                        w.line(`${fieldAccess} = input as ${baseType}`);
                    }
                    w.line("return this");
                });
                const inputExpr = inputOptional ? "input ?? {}" : "input";
                if (sliceDef.constrainedChoice) {
                    const cc = sliceDef.constrainedChoice;
                    w.line(`const wrapped = wrapSliceChoice<${baseType}>(${inputExpr}, ${JSON.stringify(cc.variant)})`);
                    w.line(`const value = applySliceMatch<${baseType}>(wrapped, match)`);
                } else {
                    w.line(`const value = applySliceMatch<${baseType}>(${inputExpr}, match)`);
                }
                if (sliceDef.array) {
                    w.line(`setArraySlice(${fieldAccess} ??= [], match, value)`);
                } else {
                    w.line(`${fieldAccess} = value`);
                }
                w.line("return this");
            });
        }
        w.line();
    }
};

export const generateSliceGetters = (
    w: TypeScript,
    tsIndex: TypeSchemaIndex,
    sliceDefs: SliceDef[],
    snapshot: SnapshotProfileTypeSchema,
) => {
    const profileClassName = tsProfileClassName(tsIndex, snapshot);
    const tsProfileName = tsResourceName(snapshot.identifier);
    const defaultMode = w.opts.sliceGetterDefault ?? "flat";
    for (const sliceDef of sliceDefs) {
        const baseName = sliceDef.baseName;
        const getMethodName = `get${baseName}`;
        const flatTypeName = tsSliceFlatAllTypeName(tsProfileName, sliceDef.typeBaseName);
        const matchRef = `${profileClassName}.${sliceDef.staticName}`;
        const matchKeys = JSON.stringify(Object.keys(sliceDef.match));
        const tsField = tsFieldName(sliceDef.fieldName);
        const fieldAccess = tsGet("this.resource", tsField);
        const baseType = sliceDef.typedBaseType;
        const isUnbounded = sliceDef.array && (sliceDef.max === 0 || sliceDef.max === undefined);

        if (isUnbounded) {
            // Unbounded slice: return an array or undefined
            const defaultReturn = defaultMode === "raw" ? `${baseType}[]` : `${flatTypeName}[]`;

            // Overload signatures
            w.lineSM(`public ${getMethodName}(mode: 'flat'): ${flatTypeName}[] | undefined`);
            w.lineSM(`public ${getMethodName}(mode: 'raw'): ${baseType}[] | undefined`);
            w.lineSM(`public ${getMethodName}(): ${defaultReturn} | undefined`);

            // Implementation
            w.curlyBlock(
                [
                    "public",
                    getMethodName,
                    `(mode: 'flat' | 'raw' = '${defaultMode}'): (${flatTypeName} | ${baseType})[] | undefined`,
                ],
                () => {
                    w.line(`const match = ${matchRef}`);
                    w.line(`const items = getArraySliceAll(${fieldAccess}, match)`);
                    w.line("if (items.length === 0) return undefined");
                    if (sliceDef.typeDiscriminator) {
                        w.line(`if (mode === 'raw') return items as ${baseType}[]`);
                    } else {
                        w.line("if (mode === 'raw') return items");
                    }
                    if (sliceDef.constrainedChoice) {
                        const cc = sliceDef.constrainedChoice;
                        w.line(
                            `return items.map(item => unwrapSliceChoice<${flatTypeName}>(item, ${matchKeys}, ${JSON.stringify(cc.variant)}))`,
                        );
                    } else {
                        w.line(`return items as unknown as ${flatTypeName}[]`);
                    }
                },
            );
        } else {
            // Single-element slice: return single item or undefined
            const defaultReturn = defaultMode === "raw" ? baseType : flatTypeName;

            // Overload signatures
            w.lineSM(`public ${getMethodName}(mode: 'flat'): ${flatTypeName} | undefined`);
            w.lineSM(`public ${getMethodName}(mode: 'raw'): ${baseType} | undefined`);
            w.lineSM(`public ${getMethodName}(): ${defaultReturn} | undefined`);

            // Implementation
            w.curlyBlock(
                [
                    "public",
                    getMethodName,
                    `(mode: 'flat' | 'raw' = '${defaultMode}'): ${flatTypeName} | ${baseType} | undefined`,
                ],
                () => {
                    w.line(`const match = ${matchRef}`);
                    if (sliceDef.array) {
                        w.line(`const item = getArraySlice(${fieldAccess}, match)`);
                        w.line("if (!item) return undefined");
                    } else {
                        w.line(`const item = ${fieldAccess}`);
                        w.line("if (!item || !matchesValue(item, match)) return undefined");
                    }
                    if (sliceDef.typeDiscriminator) {
                        w.line(`if (mode === 'raw') return item as ${baseType}`);
                    } else {
                        w.line("if (mode === 'raw') return item");
                    }
                    if (sliceDef.constrainedChoice) {
                        const cc = sliceDef.constrainedChoice;
                        w.line(
                            `return unwrapSliceChoice<${flatTypeName}>(item, ${matchKeys}, ${JSON.stringify(cc.variant)})`,
                        );
                    } else {
                        w.line(`return item as unknown as ${flatTypeName}`);
                    }
                },
            );
        }
        w.line();
    }
};

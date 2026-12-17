import type * as R4 from "./fhir-types/hl7-fhir-r4-core";
import type * as R5 from "./fhir-types/hl7-fhir-r5-core";

// Every element carries `extension?: Extension[]`, and `Extension` inlines every `value[x]` variant.
// A datatype R5 changed therefore makes *every* R4 datatype unassignable to its R5 twin, even where
// the JSON is identical. This file converts the extension values whose datatype changed, and its
// result type says so: once the extensions are R5 ones, an unchanged R4 datatype is an R5 datatype.

type ExtensionSlot = "extension" | "modifierExtension";

/** `T` with every extension slot holding R5 extensions, recursively: the type of a converted value. */
export type WithR5Extensions<T> = T extends (infer U)[]
    ? WithR5Extensions<U>[]
    : T extends object
      ? { [K in keyof T]: K extends ExtensionSlot ? R5.Extension[] : WithR5Extensions<T[K]> }
      : T;

// Explicit migration cases: TypeScript assignability alone misses removed fields.
type ChangedValue = "valueSampledData" | "valueDosage" | "valueContributor" | "valueRelatedArtifact";

const notImplemented = (variant: string): never => {
    throw new Error(`R4 → R5: converting an extension's ${variant} is not implemented`);
};

// A handler gets the value with its own nested extensions already converted (the walk is bottom-up).
const changedValues: {
    [K in ChangedValue]: (value: WithR5Extensions<NonNullable<R4.Extension[K]>>) => Partial<R5.Extension>;
} = {
    // R4 `period` is the number of milliseconds between samples; R5 states the unit explicitly.
    valueSampledData: ({ period, _period, ...rest }) => ({
        valueSampledData: { ...rest, interval: period, _interval: _period, intervalUnit: "ms" },
    }),
    // R5 moved url to document.url; left out to keep the example small.
    valueRelatedArtifact: () => notImplemented("valueRelatedArtifact"),
    // Left out to keep the example small: R5 split asNeeded[x] into asNeeded and asNeededFor,
    // and made maxDosePerPeriod a list.
    valueDosage: () => notImplemented("valueDosage"),
    // R5 deleted the Contributor datatype; a real converter needs a policy (reject, or a
    // cross-version extension).
    valueContributor: () => notImplemented("valueContributor"),
};

const isChangedValue = (key: string): key is ChangedValue => key in changedValues;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const upgradeExtension = (extension: Record<string, unknown>): Record<string, unknown> => {
    const key = Object.keys(extension).find(isChangedValue);
    if (!key) return extension;
    const { [key]: value, ...rest } = extension;
    return { ...rest, ...changedValues[key](value as never) };
};

// Bottom-up, so an extension's own nested extensions are converted before it is.
const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!isRecord(node)) return node;
    return Object.fromEntries(
        Object.entries(node).map(([key, value]) => {
            const converted = walk(value);
            const isSlot = key === "extension" || key === "modifierExtension";
            return [key, isSlot && Array.isArray(converted) ? converted.map((e) => upgradeExtension(e)) : converted];
        }),
    );
};

/**
 * Convert, at any depth, the extension values whose datatype changed between R4 and R5.
 * The result type records it: every extension slot holds R5 extensions, so unchanged datatypes assign to R5 as is.
 */
export const withR5Extensions = <T>(value: T): WithR5Extensions<T> => walk(value) as WithR5Extensions<T>;

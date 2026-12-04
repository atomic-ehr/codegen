import type { PathComponent, StructureDefinitionElement } from "./types.js";

// Helper interface for building path items with optional slicing/slice info
interface PathItemBuilder {
    slicing?: {
        discriminator?: Array<{
            type: string;
            path: string;
        }>;
        rules?: string;
        ordered?: boolean;
        min?: number;
        max?: number;
    };
    slice?: {
        min?: number;
        max?: number;
    };
    sliceName?: string;
}

export function parsePath(element: StructureDefinitionElement): PathComponent[] {
    const pathParts = element.path.split(".");
    // Skip the first part (resource type)
    const relevantParts = pathParts.slice(1);

    const path = relevantParts.map((part) => ({ el: part }) as PathComponent);

    if (path.length === 0) {
        return [];
    }

    // Add slicing/sliceName info to the last component
    const lastIndex = path.length - 1;
    const pathItem: PathItemBuilder = {};

    if (element.slicing) {
        pathItem.slicing = {
            ...element.slicing,
        };
        if (element.min !== undefined) {
            pathItem.slicing.min = element.min;
        }
        if (element.max && element.max !== "*") {
            pathItem.slicing.max = Number.parseInt(element.max, 10);
        }
    }

    if (element.sliceName) {
        pathItem.slice = {};
        if (element.min !== undefined) {
            pathItem.slice.min = element.min;
        }
        if (element.max && element.max !== "*") {
            pathItem.slice.max = Number.parseInt(element.max, 10);
        }
        pathItem.sliceName = element.sliceName;
    }

    // Merge the pathItem into the last path component
    const last = path[lastIndex];
    if (!last) return path;
    path[lastIndex] = {
        ...last,
        ...(pathItem.slicing && { slicing: pathItem.slicing }),
        ...(pathItem.slice && { slice: pathItem.slice }),
        ...(pathItem.sliceName && { sliceName: pathItem.sliceName }),
    };

    return path;
}

export function getCommonPath(path1: PathComponent[], path2: PathComponent[]): PathComponent[] {
    const common: PathComponent[] = [];
    const minLength = Math.min(path1.length, path2.length);

    for (let i = 0; i < minLength; i++) {
        const a = path1[i];
        const b = path2[i];
        if (!a || !b || a.el !== b.el) break;
        // Only keep the element name in common path, not slice info
        common.push({ el: a.el });
    }

    return common;
}

export function enrichPath(prevPath: PathComponent[], newPath: PathComponent[]): PathComponent[] {
    const enriched: PathComponent[] = [];

    for (let i = 0; i < newPath.length; i++) {
        const next = newPath[i];
        if (!next) continue;
        const prev = prevPath[i];
        if (prev && prev.el === next.el) {
            // Merge slicing info from previous path, but prefer new slice name
            enriched.push({
                ...prev,
                ...next,
                // Only preserve slicing if not present in new path
                ...(prev.slicing && !next.slicing && { slicing: prev.slicing }),
            });
        } else {
            enriched.push(next);
        }
    }

    return enriched;
}

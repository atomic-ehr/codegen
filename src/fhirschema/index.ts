// StructureDefinition -> FHIRSchema translator.
//
// Vendored from @atomic-ehr/fhirschema 0.0.14 (src/converter + src/types.ts). Codegen owns
// this copy: TypeSchema is built on the exact FHIRSchema shape this translator emits, so it
// must not change underneath us when the fhirschema package evolves (v2 moves prohibited
// elements into `excluded` and adds `refers` to canonical elements, which breaks generation).
//
// Only the translator is taken. The fhirschema validator is not used by codegen.
export { translate } from "./converter/index.js";
export type { StructureDefinition, StructureDefinitionElement } from "./converter/types.js";
export * from "./types.js";

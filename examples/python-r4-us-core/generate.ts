import * as Path from "node:path";
import { fileURLToPath } from "node:url";
import { APIBuilder, mkCodegenLogger, prettyReport } from "../../src";

const __dirname = Path.dirname(fileURLToPath(import.meta.url));

console.log("📦 Generating Python FHIR R4 Core + US Core Types...");

// US Core 8.0.1 brings hl7.fhir.r4.core in as a dependency, so a single
// generation emits both the base R4 types/profiles (bodyweight, extensions) and
// the US Core profiles. The local ExampleTypedBundle SD adds a typed-bundle profile.
const logger = mkCodegenLogger({
    prefix: "API",
    suppressTags: ["#fieldTypeNotFound", "#largeValueSet"],
});

const builder = new APIBuilder({ logger })
    .throwException()
    .fromPackage("hl7.fhir.us.core", "8.0.1")
    .localStructureDefinitions({
        package: { name: "example.folder.structures", version: "0.0.1" },
        path: Path.join(__dirname, "../typescript-custom-packages/structure-definitions"),
        dependencies: [{ name: "hl7.fhir.r4.core", version: "4.0.1" }],
    })
    // Python-only synthetic inputs, kept out of the TypeScript example's shared
    // folder. Two packages because they need opposite shapes: the collision
    // profiles must be a package with profiles, while the rootless type and the
    // resource must sit in a package with resources and no profiles at all.
    .localStructureDefinitions({
        package: { name: "example.synthetic.collisions", version: "0.0.1" },
        path: Path.join(__dirname, "structure-definitions/collisions"),
        dependencies: [{ name: "hl7.fhir.r4.core", version: "4.0.1" }],
    })
    .localStructureDefinitions({
        package: { name: "example.synthetic.types", version: "0.0.1" },
        path: Path.join(__dirname, "structure-definitions/types"),
        dependencies: [{ name: "hl7.fhir.r4.core", version: "4.0.1" }],
    })
    .python({
        allowExtraFields: false,
        primitiveTypeExtension: true,
        generateProfile: true,
        // client defaults to "fhirpy"
        // fieldFormat defaults to "camelCase"
    })
    .typeSchema({
        treeShake: {
            "hl7.fhir.r4.core": {
                "http://hl7.org/fhir/StructureDefinition/Bundle": {},
                "http://hl7.org/fhir/StructureDefinition/OperationOutcome": {},
                "http://hl7.org/fhir/StructureDefinition/DomainResource": {},
                "http://hl7.org/fhir/StructureDefinition/BackboneElement": {},
                "http://hl7.org/fhir/StructureDefinition/Element": {},
                "http://hl7.org/fhir/StructureDefinition/Patient": {},
                "http://hl7.org/fhir/StructureDefinition/Observation": {},
                "http://hl7.org/fhir/StructureDefinition/Organization": {},
                "http://hl7.org/fhir/StructureDefinition/bodyweight": {},
                // Extensions
                "http://hl7.org/fhir/StructureDefinition/patient-birthPlace": {},
                "http://hl7.org/fhir/StructureDefinition/patient-nationality": {},
                "http://hl7.org/fhir/StructureDefinition/humanname-own-prefix": {},
                "http://hl7.org/fhir/StructureDefinition/patient-birthTime": {},
            },
            "hl7.fhir.us.core": {
                "http://hl7.org/fhir/us/core/StructureDefinition/us-core-patient": {},
                "http://hl7.org/fhir/us/core/StructureDefinition/us-core-blood-pressure": {},
                "http://hl7.org/fhir/us/core/StructureDefinition/us-core-body-weight": {},
                // Restates Provenance.target, whose base type is Reference(Any):
                // the only profile here with an abstract reference target.
                "http://hl7.org/fhir/us/core/StructureDefinition/us-core-provenance": {},
            },
            "example.folder.structures": {
                "http://example.org/fhir/StructureDefinition/ExampleTypedBundle": {},
            },
            "example.synthetic.collisions": {
                // Two component slices that snake-case to one accessor name.
                "http://example.org/fhir/python/StructureDefinition/colliding-observation": {},
                // Four of them, more than the name candidates can tell apart.
                "http://example.org/fhir/python/StructureDefinition/exhausting-observation": {},
                // Three whose names differ only in punctuation.
                "http://example.org/fhir/python/StructureDefinition/punctuation-observation": {},
            },
            "example.synthetic.types": {
                // A complex type with no base, so its model has no inherited root.
                "http://example.org/fhir/python/StructureDefinition/SyntheticRoot": {},
                // A resource in a package without profiles.
                "http://example.org/fhir/python/StructureDefinition/SyntheticRecord": {},
            },
        },
    })
    .introspection({
        typeSchemas: "type-schemas",
    })
    .outputTo("./examples/python-r4-us-core/fhir_types")
    .cleanOutput(true);

const report = await builder.generate();

console.log(prettyReport(report));

if (!report.success) {
    process.exit(1);
}

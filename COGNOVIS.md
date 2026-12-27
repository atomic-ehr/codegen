# Cognovis codegen fork

`main` is the sole Cognovis integration branch. The current synchronization moved the integration onto the [atomic-ehr/codegen](https://github.com/atomic-ehr/codegen) tag `v0.0.21` at `5de74e15bdc216aead6f33550f3193e20546734a`; the merge is `2d0363fc324fd05e4bfe71decb41090de0382534`, and the [v0.0.21 synchronization report](docs/upstream-sync-2026-10-09.md) records the resolved commit identities, the conflict dispositions, and the virtual R4 `Base` reconciliation. Its merge base is upstream `c7f95a4dcc9193a6234e95fdd266c66313fe4d6d`, which is where the preceding synchronization left the integration: that one named the `2cd28e09` (v0.0.20) version-bump commit of the same upstream line and its merge was `471e1a41`. The integration before that contained upstream `debec3246a07ec3e942e9beb3a038180143b2b8e`; the [synchronization report](docs/upstream-sync-2026-09-15.md) records that artifact identity and the real cold/warm consumer evidence for the `@cognovis/codegen@0.2.4-canary.20260915075954.84da29b` canary published from source `84da29b1786fccf09f2d53354e39dfd90044627a`. The stable Codegen dist-tag and consumer pins remain unchanged. Main-landing state is recorded separately by the delivery journal. The current baseline's canary `@cognovis/codegen@0.2.4-canary.20260922080551.c02baf2` was verified against the real cognovis-fhir consumer build (`cognovis-fhir types build`, 4,506 generated JavaScript files); that build also required a FHIR Management graph-lock validator fix for the version-2 lock shape, which is a FHIR Management change, not a Codegen one. This document records the integration's disposition. The integration carries exactly two kinds of change, which are kept strictly separate:

- a **distribution overlay** — package identity, publish registry, Bun shebang, and changelog tooling. These are permanent fork properties that will never be sent upstream.
- **pending upstream contributions** — generator and CLI fixes that live on `main` only until atomic-ehr merges them. These are ordinary fork commits, never overlay paths.

Everything in this repository that differs from upstream is one or the other. A change that fits neither category does not belong on `main`.

## Branch topology

`main` is the only integration branch. It tracks the upstream baseline and is published as `origin/main`.

`cognovis/next` is **retired**. It carried the discarded canonical-resolver package, superseded open-choice work, and historical docs and tooling commits that were deliberately not retained when `main` was rebuilt on the upstream baseline. Its final head `854441ed` is preserved in the local safety ref `backup/cognovis-next-final`; the earlier `backup/cognovis-next-prerebase` ref (`ed38d129`) is kept as well. Do not branch from either — they are recovery refs, not integration branches.

Consumer snapshot branches, including `cognovis/consumer-dist`, remain independent historical branches and are outside this contract.

## The overlay contract

1. **Overlay paths are an allowlist.** Any path that differs from upstream is either on the allowlist below, or it is a pending upstream contribution. There is no third category.
2. **The apply script is the overlay.** `scripts/apply-cognovis-overlay.sh` is the executable form of this document. Hand-editing `package.json` after an upstream sync is not the overlay and will be lost.
3. **Generator sources are never overlay paths.** Nothing under `src/typeschema/` or `src/api/writer-generator/` may appear in the overlay. A generator change is by definition an upstream contribution, and the apply script refuses to write such a path.

### Overlay allowlist

This block is machine-readable and is the single source of truth. `scripts/apply-cognovis-overlay.sh` parses it directly, both to decide what it may write and to check itself; editing the prose around it changes nothing.

```overlay-allowlist
package.json
.gitignore
.github/workflows/ci.yml
.github/workflows/release.yml
.github/workflows/sdk-tests.yml
.github/workflows/toolchains.yml
Makefile
scripts/release.sh
scripts/verify-release-tarball.sh
scripts/apply-cognovis-overlay.sh
scripts/sync-upstream.sh
scripts/dev/preflight.sh
CONTRIBUTING.md
cliff.toml
CHANGELOG.md
COGNOVIS.md
src/cli/index.ts
tsup.config.ts
```

### How each path is applied

| Path | Mode | What the overlay owns |
|---|---|---|
| `package.json` | patch | `name` (`@cognovis/codegen`), the `prepare` script, and `allowScripts` — and nothing else. Dependencies and version stay upstream's; the release script owns the version. There is deliberately **no `allowScripts` field** — see [npm 12 and git installs](#npm-12-and-git-installs) — and `--verify` asserts it stays absent here and in the applied tree. |
| `.gitignore` | patch | Appends `.intake/`. The `Library-managed project installs` block is not reapplied: although it is committed on `main` — the agent tooling writes it in place — it enumerates per-machine install paths, so a fresh apply deliberately drops it and `library` regenerates it on whatever machine next installs those files. |
| `.github/workflows/ci.yml` | patch | The consumer smoke-test import, `@atomic-ehr/codegen` to `@cognovis/codegen`, Bun setup for every package-manager leg because the Cognovis CLI distribution uses a Bun shebang, `bun-version: latest` on every `setup-bun` step, and the package-managers Node setup on the latest LTS (`node-version: lts/*`, `check-latest: true`), which stays because the npm and pnpm legs need Node for their CLIs and the `node generate.mjs` consumer run. Upstream keeps ownership of the job matrix. |
| `.github/workflows/sdk-tests.yml` | patch | Toolchain requests only (Library toolchains standard): `bun-version: latest` on every `setup-bun` step, and `python-version: "3.14"` with `check-latest: true` on every `setup-python` step. Upstream keeps ownership of the jobs. |
| `.github/workflows/toolchains.yml` | copy | CI job that runs the Library toolchains check (`.agents/standards/toolchains/scripts/check_toolchain_versions.py`) on push and pull request. Does not exist upstream. `.agents/` is installed per machine and is not part of the overlay, so in a fresh upstream-plus-overlay tree the job has no checker to run until the Library standard is installed. |
| `Makefile` | patch | Two single-line patches, no target added or removed. `PYTHON=python3.13` becomes `python3.14`, the Python minimum of the Library toolchains standard. And the `test` target's `find` expression stops excluding the whole of `multi-package/`: it keeps skipping the three heavy fixtures (`cda`, `local-package`, `sql-on-fhir`, which `test-multi-package` runs) but picks up `multi-root*.test.ts`, the only coverage of three retained fork divergences. Without that, the pair ran in no target CI or the release workflow executes — both run `make test`. Each target's body is otherwise upstream's. |
| `.github/workflows/release.yml` | copy | The whole publish pipeline: `npm.cognovis.de`, the `@cognovis` scope, `COGNOVIS_NPM_TOKEN`, and the GitHub release step. Upstream edits to this file are intentionally discarded. |
| `scripts/release.sh` | copy | Version derivation and `git-cliff` changelog generation. Supersedes the upstream script. Also owns three release-safety properties. The monotonicity guard: the version about to be released must be strictly greater, by semver precedence, than the one in `package.json`, whether it was derived or passed as an argument — `release.yml` publishes with `npm publish --tag latest`, so this is what keeps a derivation bug from repointing `latest` at older code. Additive changelog generation: `--unreleased --tag … --prepend`, never a full `-o` regeneration, because this repository's committed `CHANGELOG.md` cannot be reproduced by one (no `commit_preprocessors` since `29b55443`, and the inherited `v0.0.*` sections are outside `cliff.toml`'s `tag_pattern`). And a git-cliff resolution that probes the binary actually runs before trusting it, falling back to a pinned `npx --yes git-cliff@2.14.2` so a release cannot silently change changelog tooling. |
| `scripts/verify-release-tarball.sh` | copy | Post-pack smoke that installs the named tarball and runs `atomic-codegen generate --config` against a sliced-choice fixture. Does not exist upstream. |
| `CONTRIBUTING.md` | copy | The maintainer release section: `bun run release`, `npm.cognovis.de`, and the package-identity evidence contract. Upstream's npmjs.org release steps are intentionally discarded. |
| `scripts/apply-cognovis-overlay.sh` | copy | The overlay applicator itself. It is an overlay path for the same reason as every other entry here: it differs from upstream, it will never be sent upstream, and contract decision 1 leaves no third category. Copying it means a fresh upstream checkout plus the overlay can reapply and re-verify itself without this repository. |
| `scripts/sync-upstream.sh` | copy | The upstream sync runbook in executable form (see [Syncing with upstream](#syncing-with-upstream)). Fork-only for the same reason as the applicator: upstream has no upstream to merge from. |
| `scripts/dev/preflight.sh` | copy | Pre-push preflight run by the managed global pre-push hook (`~/.githooks/pre-push`) when a repository ships it. Runs the Library toolchains check and preserves its exit code. Does not exist upstream; like `toolchains.yml`, it needs the per-machine `.agents/` install. |
| `cliff.toml` | copy | Changelog configuration. Does not exist upstream. Owns the `tag_pattern` that confines version derivation to the fork's own release lineage: a synchronization fetches upstream's release tags into this repository, and without it `--bumped-version` answers from upstream's `v0.0.*` line instead of the fork's. |
| `CHANGELOG.md` | generated | Allowlisted so it is never mistaken for an upstream file, but **not written by the apply script** — `git-cliff` regenerates it during a release. |
| `COGNOVIS.md` | copy | This contract. Does not exist upstream. |
| `src/cli/index.ts` | patch | **Line 1 only**: the `#!/usr/bin/env node` shebang becomes `#!/usr/bin/env bun`. This is the single `src/**` path in the overlay; it is permitted because the file's entire delta from upstream is that one line, and the Bun runtime choice is a distribution decision that upstream will not take. Contract decision 3 still holds — it is not a generator path, and the apply script writes nothing else in this file. |
| `tsup.config.ts` | patch | The shebang written into the bundled CLI, likewise `node` to `bun`. The `noExternal` entry for Canonical Manager is not overlay: it belongs to the retained single-index addition below and leaves with its patch. |

### npm 12 and git installs

`main` carried `"allowScripts": ["@atomic-ehr/codegen"]` from `18ffacf0` until codegen-81z, on the belief that npm 12 reads the field to admit this package's own `prepare` build during `npm install -g git+<url>#<ref>`. Measured against npm 12.0.2, it does not, in three independent ways:

- **Wrong consumer.** `lib/utils/resolve-allow-scripts.js` reads `allowScripts` from the *root project* at `npm.prefix`, and skips that layer outright when `npm.global` is set. A dependency manifest never authorizes its own scripts, and a `-g` install consults no project manifest at all.
- **Wrong shape.** The field is an object map of spec to boolean, `{"pkg": true}`. An array parses to `{"0": "pkg"}`, whose value is a string rather than `true`, so the matcher counts it as neither allow nor deny. In a project-scoped install of a dependency with a `postinstall`, the array form behaves exactly like having no field at all, while the object map is honoured.
- **Not the gate anyway.** For a git dependency, `prepare` is run by pacote's `DirFetcher`, which gates on `ignore-scripts` alone and never consults the policy. The build produces `dist` in the clone before the tarball is packed, with or without the field.

What actually blocks a git install on npm 12 is a different setting: `allow-git` now defaults to `none`, so the install fails with `EALLOWGIT` before any script question arises. The working command is

```bash
npm install -g --allow-git=root git+https://github.com/cognovis/codegen.git#main
```

Do **not** add `--allow-scripts` to it. In a global install the flag is accepted, but it is inherited by the project-scoped install pacote runs inside the clone to prepare the git dependency, and that install rejects it with `EALLOWSCRIPTS` — which is the error `18ffacf0` was reacting to. The field it added in response was inert; removing `--allow-scripts` is what makes the install work.

### Deliberately not in the overlay

These paths differ between `upstream/main` and `main`, and each one is excluded on purpose:

| Path | Why it is not overlay |
|---|---|
| `README.md` | Documents retained multi-root package selection and diagnostics plus the upstream descriptor, terminology, and JSON TypeScript option surfaces. |
| `CLAUDE.md` | Documents the remaining profile constraints and the upstream extensionless/default versus explicit Node ESM configuration. |
| `docs/design/profiles.md` | Carries fork profile examples and constraint documentation around the upstream descriptor surface. |
| `docs/upstream-sync-2026-09-15.md` | Bounded evidence and residual-risk record for the verified `debec324` integration. |
| `docs/upstream-sync-2026-10-09.md` | Bounded evidence and residual-risk record for the v0.0.21 (`5de74e15`) integration. |
| `docs/standards/upstream-contributions.md` | Contribution guidance derived from maintainer feedback, proposed as documentation rather than generator or distribution behavior. |
| `tsconfig.json` | `resolveJsonModule` exists to support the CLI version fix that reads `package.json` — pending upstream contribution, not distribution identity. |
| `bun.lock` | Derived from `package.json`; regenerate with `bun install` after applying the overlay. |
| `.library.lock` | Machine-local agent tooling state. Never part of a distribution. |
| `.intake/` | Machine-local scratch directory; ignored, never committed. |
| `.agents/**`, `.claude/**`, `.codex/**`, `AGENTS.md` | Project-local Library/agent tooling, managed in place. Never part of a distribution and never sent upstream. |
| `src/typeschema/**`, `src/api/writer-generator/**` | Forbidden by contract decision 3. |
| `src/utils/log.ts` | Adds the `#packageVersionMismatch` log tag used by the retained multi-root dependency-drift diagnostic — pending upstream contribution. |
| `src/api/builder.ts` | Retains the fork's one-version-per-package root-conflict and resolved-dependency drift diagnostics on top of the upstream Canonical Manager integration. |
| `patches/**` | Bun `patchedDependencies` for Canonical Manager `0.0.28`: an opt-in `deferInit` loader option so the builder installs and indexes the complete package set once. The dependency version stays upstream's; the patch goes when Canonical Manager ships an equivalent batch API. |
| `src/api/generate-config.ts` | The generate command and TypeScript JSON options are upstream (#211, #217, #222). The remaining delta is isolated builder-scoped dependency pins. |
| `src/cli/commands/**`, `test/**`, `assets/**`, `examples/**` | Generator and CLI behavior plus its evidence — all pending upstream contributions. |

The table above is prose for humans. The block below is its machine-readable form: glob patterns for every path that may legitimately differ from upstream without being overlay. `--audit` classifies the real fork diff against the allowlist and these patterns together, and fails on any path matching neither — that is what makes "no third category" an executable rule rather than an assertion.

```non-overlay-patterns
AGENTS.md
CLAUDE.md
README.md
.agents/*
.claude/*
.codex/*
docs/design/profiles.md
docs/upstream-sync-2026-09-15.md
docs/upstream-sync-2026-10-09.md
docs/standards/upstream-contributions.md
tsconfig.json
bun.lock
.library.lock
src/typeschema/*
src/api/writer-generator/*
src/api/builder.ts
src/api/generate-config.ts
src/cli/commands/*
src/utils/log.ts
patches/*
test/*
assets/*
examples/*
```

## Pending upstream contributions

Fork changes in the verified integration that carry generator or CLI behavior. They leave the fork delta when upstream merges equivalent behavior. None of them may be added to the overlay allowlist.

### Integrated upstream contributions

| PR | Candidate disposition at upstream `v0.0.21` (`5de74e15`) |
|---|---|
| [#218](https://github.com/atomic-ehr/codegen/pull/218) | The normalized terminology surface, package filter, open verification labels, and special `unverifiable` handling are upstream. The fork carries no separate terminology writer or register implementation. |
| [#219](https://github.com/atomic-ehr/codegen/pull/219) | `moduleSpecifierStyle` replaces the fork's unconditional `.js` rewrite. The upstream default is `extensionless`; Node ESM consumers and the checked-in Node regression/example opt into `node-esm`. The older [#213](https://github.com/atomic-ehr/codegen/pull/213) is closed and superseded. |
| [#222](https://github.com/atomic-ehr/codegen/pull/222) | JSON configuration exposes and validates the TypeScript module-specifier and terminology options. The integration uses upstream's implementation. |
| [#223](https://github.com/atomic-ehr/codegen/pull/223), [#225](https://github.com/atomic-ehr/codegen/pull/225) | Generated resource-profile descriptors are upstream. #225 normalizes `resourceType` resolution through `TypeSchemaIndex` and removes the redundant helper retained by the older fork baseline. |
| [#220](https://github.com/atomic-ehr/codegen/pull/220), [#227](https://github.com/atomic-ehr/codegen/pull/227) | #220 is closed and replaced by merged #227. The integration uses upstream's explicit expansion of abstract resource-family reference targets. |
| [#228](https://github.com/atomic-ehr/codegen/pull/228) | Merged. Replaces the fork's optional/repeating profile-constraint handling: declare arity, validate every repetition, and keep fixed equality apart from containment. The fork carries no separate implementation. |
| [#229](https://github.com/atomic-ehr/codegen/pull/229), [#231](https://github.com/atomic-ehr/codegen/pull/231) | Merged. Complex-extension factory inputs and the flat/`vflat` getter contract are upstream; the fork's factory and flat-input overrides are dropped. |
| [#230](https://github.com/atomic-ehr/codegen/pull/230), [#233](https://github.com/atomic-ehr/codegen/pull/233) | Merged. `outputTo` is independent of generator configuration order, and the R4 extension redirect is upstream. |
| [#234](https://github.com/atomic-ehr/codegen/pull/234) | Merged upstream as `5e6c820bccd908246bb6e85e5c49dc1db912ed4b` on 2026-09-24, already an ancestor of the `c7f95a4d` merge base. Tree-shaken nested and slice-match reference targets keep their declaring package identity upstream; `src/typeschema/ir/tree-shake.ts` carries no fork delta. The entry that still listed this as retained and open was stale from the previous synchronization. |
| [#236](https://github.com/atomic-ehr/codegen/pull/236) | Merged upstream as `ce277371b55355440b083f661d6d13a4c268406a` on 2026-09-25, carrying the fork's own commit `a3b4e3c99eefe639c706a5856f6260f69efdadbd` unchanged, then refined by upstream `f6a9fb7c` (a write-generator test for a `Base`-typed element), `ab564be3` (its snapshots) and `eacc4591` (its comments). After the merge `src/typeschema/core/field-builder.ts`, `src/typeschema/core/nested-types.ts`, `src/typeschema/ir/logic-promotion.ts`, `src/typeschema/types.ts` and `test/unit/typeschema/transformer/logical-base.test.ts` are byte-identical to v0.0.21, so there is exactly one implementation and it is upstream's. `isVirtualFhirBaseCanonical` in `src/typeschema/register.ts` is its single helper. |

#208–#212 and #215–#219 remain in the ancestry. The integration additionally includes #222, #223 as normalized by #225, #227, #228, #229, #231, #233, #234, #236, Canonical Manager patch handling, and upstream's in-memory generation and test-cache changes through `5de74e15`.

The v0.0.21 delta (35 commits, `c7f95a4d..5de74e15`) additionally brings upstream behavior the fork never implemented, so it has no fork counterpart to retire: Python profile generation gains a per-package barrel of re-exported profiles, keeps colliding accessor names apart, gives the complex-extension getter a `vflat` mode, gives a rootless promoted logical model a pydantic model root, types a nested backbone element as itself, and names the family a reference was widened from; the Python generator stops importing the TypeScript ones; and both the TypeScript and Python writers now check every entry of a repeating reference element instead of only the first. `assets/api/writer-generator/python/**` carries no fork delta at all, and the fork's delta in `src/api/writer-generator/typescript/profile-validation.ts` is only the `tsProfileClassName` signature of the retained deterministic-name work. `src/api/writer-generator/python/**` carried none either at integration time; it now carries the four Python generator fixes listed under "Retained fork additions", which correct parts of this upstream behavior rather than overlapping a separate retained one.

Adopting that upstream behavior is not the same as endorsing it. The adversarial review of this integration found defects inside it — colliding Python slice accessors sharing one match constant, the all-candidates-collide fallback that shadows an earlier setter, a rootless fhirpy model emitting `FhirpyBaseModel` without its import, the root package importing a `profiles` subpackage that was never emitted, the repeating-reference check rejecting a permitted `Reference(Any)` target when tree shaking has narrowed the list, and a cosmetic backslash in the generated package barrels. All are upstream's. They were first recorded as outbound-contribution candidates and left unpatched; that did not hold. The reference-target check and the four Python generator defects are now fixed on this branch and listed under "Retained fork additions" — the reference check after independent verification rejected valid data, and the Python defects after the coordinating root ruled them open conformance work. Only the cosmetic backslash stays deferred. Every fix remains an outbound-contribution candidate, to be rebuilt on a clean upstream baseline as `docs/standards/upstream-contributions.md` §9 requires. The [v0.0.21 synchronization report](docs/upstream-sync-2026-10-09.md) records each with its reproduction.

Future pull request branches are built on a clean `upstream/main` rather than cherry-picked from the fork. They regenerate their own artifacts, and internal tracker IDs are stripped from the contributed code.

### Retained fork additions

These remain real deltas from upstream in the integration. They are generator contributions rather than overlay paths:

| Subject | Candidate behavior |
|---|---|
| Python slice-match constants follow the accessor name | Each slice's match constant is named from that slice's resolved, collision-free accessor name, computed once in `resolveProfileMethodBaseNames` (`src/api/writer-generator/python/profile-naming.ts`) and read by the declaration, the getters, the setters and the `create_resource` factory. Upstream named it from the raw slice name, so two slices whose names snake-case alike — `alleleDatabase` and `allele_database` — declared one constant twice; Python keeps the last, so both slices' accessors read and wrote the second slice and one slice's data overwrote the other's. Real trigger: the cognovis/codegen#29 verifier's reproduction on the `0.3.0` candidate. Proven in `examples/python-r4-us-core/test_slice_name_collisions.py`. Not yet contributed upstream. |
| Python accessor names never reuse a reserved name | When every name candidate of a slice or extension accessor is taken, `pyAccessorBaseName` returns the first free `<preferred>_2`, `<preferred>_3`, … — the TypeScript writer's suffix scheme — instead of the reserved preferred name, which made the module declare that accessor twice and shadow the earlier one. Real trigger: four slices that snake-case alike, past the field-qualified candidates. Proven in the same example test. Not yet contributed upstream. |
| TypeScript slice names stay apart | `collectSliceDefs` (`src/api/writer-generator/typescript/profile-slices.ts`) resolves the accessor, static match field and type names of a profile's slices once, and every reference reads them from the slice definition. A name only one slice asks for is unchanged; slices that share one choose in order of field and slice name, past the names of field and extension accessors, and an exhausted choice gets `_2`, `_3`, …. Upstream derived the static field and the types from the raw slice name, so the slices `a-b`, `a.b` and `a_b`, or one slice name on two fields, declared a member twice, and the accessor fallback returned a reserved name. Proven in `test/api/write-generator/profile-slice-name-collision.test.ts`. Not yet contributed upstream. |
| Rootless Python complex types import their model root | `generateBasePy` imports `FhirpyBaseModel` whenever a type it emits into `base.py`, a nested one included, takes the rootless fallback in `getSuperClasses`; upstream imported it only into resource modules, so such a `base.py` raised `NameError` on import. `client: "none"` is unchanged. Real trigger: a complex type with no base definition under the default fhirpy client. Proven in `examples/python-r4-us-core/test_rootless_model.py`. Not yet contributed upstream. |
| The Python root package imports only emitted `profiles` subpackages | The root `fhir_types/__init__.py` imports a resource package's `profiles` subpackage only where one was emitted, from one per-package profile map shared with the code that emits them. Upstream imported it for every resource package whenever profile generation was on, so a package without profiles made `import fhir_types` raise `ModuleNotFoundError`. Real trigger: narrow tree shaking that leaves R4 core no profile, found by the cognovis/codegen#29 verifier; a custom-resource package without profiles triggers it the same way. Proven in `examples/python-r4-us-core/test_root_package_init.py`. Not yet contributed upstream. |
| Open reference targets are not validated as a closed set | A reference whose *declared* target is abstract — `Reference(Any)`, which declares `Resource` — admits any resource, so no allow-list is emitted for it. `referenceAllowedTypes` in `src/typeschema/utils.ts` returns nothing for such a target, and both writers already emit a check only for a non-empty list, so one change covers TypeScript and Python. A genuinely closed declared target set is still validated, on every entry of a repeating element. `expandAbstractTargets` and `effectiveResource` are untouched: the type side consumes them to render a family target as `string /* Resource */`, which is the openness this aligns validation with. Real trigger: the cognovis-fhir release tree-shakes the index, so the family behind `Reference(Any)` is a subset of FHIR's resources, and expanding it into a closed list rejected valid data — a published `0.3.0` candidate rejected `Organization/org-1` on US Core `Provenance.target`, verified against the packed tarball. Upstream's `b7ec6cde` made the check read every entry of a repeating element, which is correct and is what exposed this; it is kept. Not yet contributed upstream, and an outbound-contribution candidate because it corrects behavior upstream shipped in v0.0.21. |
| Dependency pins | Each builder resolves its own `forceDependencies` map and receives a distinct Canonical Manager package-patch configuration — the remaining delta in `src/api/generate-config.ts`. The shared-cache caveat recorded against Canonical Manager `0.0.26` stands unchanged: its on-disk cache key does not include patches, so successive builders using identical roots and the same working directory can reuse the first patched manifest; use separate working directories or reset the cache when pin maps differ. v0.0.21 moves the dependency to `0.0.28` (`026b5121`); that caveat was not re-measured against `0.0.28` in this synchronization. |
| One Canonical Manager index per package set | The builder constructs its manager with `deferInit` (carried as `patches/@atomic-ehr%2Ffhir-canonical-manager@0.0.28.patch`), so `addPackages`, `addLocalPackage` and `addTgzPackage` only register their input and `generate()`'s single `init()` installs and indexes the complete set. Canonical Manager `0.0.28` through `0.0.37` rebuild on every addition, so a cold run with *n* local folders and archives wrote *n* + 1 full indexes, one per prefix of the package list. An archive's identity is read from its `package.json` without installing it; an archive without one falls back to the install-based identification. An injected manager keeps its own behavior. A deferred archive also adds its content hash to the cache key, so replacing an archive at the same path with the same package version rebuilds. Bun applies the patch at install and `tsup.config.ts` bundles Canonical Manager (`noExternal`), so a release installed with npm runs the patched code. An npm-built git install bundles the stock dependency, builds against its declarations and keeps the per-addition rebuild. Proven in `test/api/write-generator/multi-package/single-index-build.test.ts`. Not yet contributed to Canonical Manager. |
| Multi-root generation | A shared closure selects one version per package name. Competing exact root versions fail, exact declared dependency drift is reported, and duplicate canonicals from concrete package versions fail instead of silently collapsing. Collision-safe package directories remain a writer defense; the public builder does not promise simultaneous generation of several versions of one package. Aligned with the maintainer's one-version-per-package decision ([#151](https://github.com/atomic-ehr/codegen/pull/151)); no resolver fallbacks are used. |
| Deterministic TypeScript profile names | Profiles of one package that share a generated module or class name form one collision group. The highest canonical URL in code-unit order keeps the shared names; every other member is generated under a canonical-derived name, with a numeric suffix when that name is also taken, and one log report per group names all canonicals. Upstream writes by `StructureDefinition.name` with last-writer-wins, so the surviving definition depended on the package set. Real trigger: adding `hl7.fhir.eu.eps`/`hl7.fhir.uv.ips` to the cognovis-fhir release changed 7 r4-core classes. Not yet contributed upstream. |
| Nested base types owned by the specialization | A constraint profile's nested type reuses the specialization's nested URL and package, so the TypeSchema index keeps one owner per nested key: the defining specialization, then another specialization, then a profile, with equal ranks decided by owner package and canonical in code-unit order. Upstream registers every nested type with last-writer-wins, so slice choice variants and choice wrapping came from whichever profile was written last. Real trigger: `dental-chart-state` restricting `Observation.component.value[x]` truncated the `SliceFlat` types of 31 Observation profiles in the cognovis-fhir release, and adding `hl7.fhir.eu.eps`/`hl7.fhir.uv.ips` changed them. Not yet contributed upstream. |
| Profile factories and constraints | The integration retains the factory inputs, defaults, complex extension fields, slice accessors, and fixed/pattern constraint behavior already landed in the `d2ae11cd` fork baseline. |

### Upstream work not integrated

| PR | Status and boundary |
|---|---|
| [#207](https://github.com/atomic-ehr/codegen/pull/207) | Closed on upstream without merging; the maintainer slice-fact refactor is not part of v0.0.21. Nothing in the fork depends on it. |
| [#224](https://github.com/atomic-ehr/codegen/pull/224) | Closed; its factory behavior is covered by merged #229 and its later collision repair by the merged follow-up. |
| `upstream/main` beyond v0.0.21 | `upstream/main` is ahead of the integrated tag. This synchronization deliberately integrates the released tag commit `5de74e15`, not that tip; commits after the tag are a later synchronization's subject. |

## Applying the overlay

Run from this repository against a clean checkout of the upstream baseline:

```bash
scripts/apply-cognovis-overlay.sh /path/to/upstream-checkout
bun install   # regenerate bun.lock from the patched package.json
```

To prove the overlay still holds — the script builds a pristine `upstream/main` tree in a temporary directory, applies itself, and asserts that the changed path set is a subset of the allowlist above and contains no generator path:

```bash
scripts/apply-cognovis-overlay.sh --verify
scripts/apply-cognovis-overlay.sh --audit   # classify this repository's real diff
scripts/apply-cognovis-overlay.sh --list    # print the parsed allowlist
```

The two checks prove different things and both fail closed:

- `--verify` proves the **applicator**. An unparseable allowlist block, a written path that is not allowlisted, a patch whose pattern no longer matches upstream, any change under `src/typeschema/` or `src/api/writer-generator/`, or an `allowScripts` field reappearing in this repository or in the tree the overlay just produced, exits non-zero.
- `--audit` proves **this repository**. It classifies every path of `git diff --name-only upstream/main HEAD` against the allowlist and the non-overlay patterns, and exits non-zero on any path that matches neither or both. This is the enforcement behind contract decision 1: when a future sync adds a file that nobody has classified, `--audit` fails, rather than this document quietly going out of date.

## Syncing with upstream

`main` is published and carries fork commits, so it is never fast-forwardable from `upstream/main`. A sync is therefore a **merge of `upstream/main` into `main`** — never a rebase of the published branch, and never a force push. `scripts/sync-upstream.sh` is that procedure in executable form; it contains no `rebase` and no `--force`.

Run it from a clean `main` checkout: `--merge` and `--push` refuse any other branch or a dirty working tree. A dry run works from anywhere, and always reports on `main` — it compares `refs/heads/main` with `upstream/main` regardless of which branch is checked out.

```bash
scripts/sync-upstream.sh                 # 1. dry run (default): fetch and report only
scripts/sync-upstream.sh --merge         # 2. merge upstream/main, then run the gate
scripts/sync-upstream.sh --merge --push  # 3. ... and publish main once the gate passed
```

Each step is deliberately separate, and each is safe to stop after:

1. **Dry run.** Fetches `upstream` and reports the checkout, the tips of `main` and `upstream/main`, how many commits `main` is ahead (the fork commits listed above) and behind, and whether a merge is needed. It changes nothing in the checkout, but the fetch itself is real: it moves the `upstream/*` remote-tracking refs, which every worktree of this repository shares. Pass `--no-fetch` to report against the refs already on disk — the safer form when reporting from a task worktree.
2. **`--merge`.** Merges `upstream/main` into the current `main` checkout, then runs the gate. The gate is, in order: `scripts/apply-cognovis-overlay.sh --audit`, the focused regression tests, and `bun run build`. It runs after every merge, including a no-op one, so a green run also certifies that the fork classification still holds. Any failing step exits non-zero and leaves the merge local and unpublished.
3. **`--push`.** Pushes `main` to `origin`, plainly. It is reachable only together with `--merge` and only after the gate passed in that same invocation; `--push` on its own is rejected. There is no path through this script that publishes an unverified merge.

The gate's regression surface is `test/unit/api/writer-generator/typescript/profile-slices.test.ts`, `test/unit/typeschema/field-builder.test.ts`, and `test/api/write-generator/typescript.test.ts` — the tests covering the pending upstream contributions most likely to be disturbed by an upstream merge. When one of them fails after a merge, the fork commit it belongs to is listed under [Pending upstream contributions](#pending-upstream-contributions); a failure there usually means upstream reworked the same code and the fork commit needs rebuilding on top, not that the test is wrong.

### When the merge conflicts

The script stops, prints the conflicted paths, and leaves the merge in progress. Nothing has been pushed. Two ways out:

```bash
git merge --abort                 # roll back; main is untouched
# ... or resolve, then:
git add <path>... && git commit
scripts/sync-upstream.sh --merge  # rerun: sees nothing to merge and runs the gate
```

Resolve by category, using the tables above:

- **Overlay paths** (`package.json`, `.github/workflows/release.yml`, …) — resolve in favour of the Cognovis side, or take upstream's and reapply with `scripts/apply-cognovis-overlay.sh`. The apply script is the authority; a hand-merged overlay path is a guess.
- **Pending upstream contributions** (generator and CLI sources, tests, examples) — resolve in favour of the fork commit unless upstream has merged that contribution, in which case take upstream's and drop the fork commit from the table above.
- **A new, unclassified path** — the overlay audit in the gate will fail on it. Classify it in this document first: allowlist it, or record it as a non-overlay pattern. Do not silence the audit.

After a sync that changes `package.json`, rerun `bun install`.

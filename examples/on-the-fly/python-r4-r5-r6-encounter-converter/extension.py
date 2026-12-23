from typing import Any, TypeVar

from pydantic import BaseModel

Model = TypeVar("Model", bound=BaseModel)

# Every element carries `extension`, and `Extension` inlines every `value[x]` variant, so even a datatype
# R5 left alone (Period, Reference, ...) can hold one R5 changed. Each release also has its own classes:
# an R4 Period is never an R5 Period, for mypy or for pydantic. This module moves a value across by
# dumping it to FHIR JSON, converting the extension values that changed, and validating the result as the
# target class. The models forbid unknown fields, so whatever is not converted here fails validation.


def dump(value: BaseModel) -> dict[str, Any]:
    """FHIR JSON of a model. `serialize_as_any` keeps the fields of a contained resource's own class."""
    return value.model_dump(by_alias=True, exclude_none=True, serialize_as_any=True)


def _upgrade_extension(extension: dict[str, Any]) -> dict[str, Any]:
    if "valueSampledData" not in extension:
        return extension
    # R4 `period` is the number of milliseconds between samples; R5 states the unit explicitly.
    sampled = {**extension["valueSampledData"], "intervalUnit": "ms"}
    for old, new in (("period", "interval"), ("_period", "_interval")):
        if old in sampled:
            sampled[new] = sampled.pop(old)
    return {**extension, "valueSampledData": sampled}


def _walk(node: Any) -> Any:
    if isinstance(node, list):
        return [_walk(item) for item in node]
    if not isinstance(node, dict):
        return node
    converted = {key: _walk(value) for key, value in node.items()}
    for slot in ("extension", "modifierExtension"):
        if slot in converted:
            converted[slot] = [_upgrade_extension(extension) for extension in converted[slot]]
    return converted


def to_r5(value: BaseModel, target: type[Model]) -> Model:
    """Convert an R4 datatype to its R5 class `target`, including extension values at any depth.

    Raises `pydantic.ValidationError` when the value holds something R5 changed and `_walk` does not convert.
    """
    return target.model_validate(_walk(dump(value)))

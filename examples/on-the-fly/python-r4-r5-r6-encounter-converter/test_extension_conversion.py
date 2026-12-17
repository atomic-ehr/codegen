import pytest
from pydantic import ValidationError

from converter import encounter_r4_to_r5
from extension import dump, to_r5
from fhir_types import hl7_fhir_r4_core as R4
from fhir_types import hl7_fhir_r5_core as R5

TRACE = "http://example.org/fhir/StructureDefinition/monitoring-trace"


def r4_with(extension: R4.Extension) -> R4.Encounter:
    """A valid R4 Encounter whose period carries the extension."""
    period = R4.Period(start="2026-03-01T09:00:00Z", extension=[extension])
    return R4.Encounter(status="finished", class_=R4.Coding(code="AMB"), period=period)


# demo: converting extension values whose datatype changed


def test_a_sampled_data_inside_an_extension_is_converted_wherever_it_sits() -> None:
    # Period itself did not change between R4 and R5, but SampledData did: `period` became `interval`
    # plus a required `intervalUnit`.
    sampled = R4.SampledData(origin=R4.Quantity(value=0), period=10, dimensions=1, data="1 2 3")
    trace = R4.Extension(url=TRACE, valueSampledData=sampled)
    converted = {
        "url": TRACE,
        "valueSampledData": {
            "origin": {"value": 0},
            "interval": 10,
            "intervalUnit": "ms",
            "dimensions": 1,
            "data": "1 2 3",
        },
    }

    r5 = encounter_r4_to_r5(r4_with(trace))
    assert r5.actualPeriod is not None
    assert dump(r5.actualPeriod)["extension"] == [converted]

    nested = encounter_r4_to_r5(r4_with(R4.Extension(url=TRACE, extension=[trace])))
    assert nested.actualPeriod is not None
    assert dump(nested.actualPeriod)["extension"] == [{"url": TRACE, "extension": [converted]}]

    # The extension of a primitive: `_start`.
    start = R4.Period(startExtension=R4.Element(extension=[trace]))
    assert dump(to_r5(start, R5.Period)) == {"_start": {"extension": [converted]}}


@pytest.mark.parametrize(
    ("extension", "rejected"),
    [
        # R5 made maxDosePerPeriod a list.
        (
            R4.Extension(url=TRACE, valueDosage=R4.Dosage(maxDosePerPeriod=R4.Ratio(numerator=R4.Quantity(value=1)))),
            "valueDosage.maxDosePerPeriod",
        ),
        # R5 moved url to document.url.
        (
            R4.Extension(
                url=TRACE, valueRelatedArtifact=R4.RelatedArtifact(type="documentation", url="https://example.org/doc")
            ),
            "valueRelatedArtifact.url",
        ),
        # R5 deleted the Contributor datatype.
        (R4.Extension(url=TRACE, valueContributor=R4.Contributor(type="author", name="Ann")), "valueContributor"),
    ],
)
def test_changes_the_example_leaves_out_fail_validation(extension: R4.Extension, rejected: str) -> None:
    with pytest.raises(ValidationError) as error:
        encounter_r4_to_r5(r4_with(extension))
    assert [".".join(map(str, e["loc"])) for e in error.value.errors()] == [f"extension.0.{rejected}"]


def test_a_datatype_that_itself_changed_still_has_to_be_converted() -> None:
    # Converting extensions does not help: R5 SampledData requires intervalUnit and has no `period`.
    sampled = R4.SampledData(origin=R4.Quantity(value=0), period=10, dimensions=1)
    with pytest.raises(ValidationError, match="intervalUnit"):
        to_r5(sampled, R5.SampledData)

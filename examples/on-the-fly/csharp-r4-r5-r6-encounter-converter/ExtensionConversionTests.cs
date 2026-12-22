using System.Text.Json.Nodes;
using NUnit.Framework;
using R4 = FhirTypes.Hl7FhirR4Core;
using R5 = FhirTypes.Hl7FhirR5Core;

namespace EncounterConverter;

public class ExtensionConversionTests
{
    private const string Trace = "http://example.org/fhir/StructureDefinition/monitoring-trace";

    /// <summary>A valid R4 Encounter whose period carries the extension.</summary>
    private static R4.Encounter R4With(R4.Extension extension) => new()
    {
        Status = R4.EncounterStatusEnum.Finished,
        Class = new R4.Coding { Code = "AMB" },
        Period = new R4.Period { Start = "2026-03-01T09:00:00Z", Extension = [extension] },
    };

    // demo: converting extension values whose datatype changed

    [Test]
    public void ASampledDataInsideAnExtensionIsConvertedWhereverItSits()
    {
        // Period itself did not change between R4 and R5, but SampledData did: `period` became `interval` plus
        // a required `intervalUnit`.
        var sampled = new R4.SampledData { Origin = new R4.Quantity { Value = 0 }, Period = 10, Dimensions = 1, Data = "1 2 3" };
        var trace = new R4.Extension { Url = Trace, ValueSampledData = sampled };
        var converted = $$"""
            {
              "url": "{{Trace}}",
              "valueSampledData": { "origin": { "value": 0 }, "interval": 10, "intervalUnit": "ms", "dimensions": 1, "data": "1 2 3" }
            }
            """;

        var r5 = Converter.EncounterR4ToR5(R4With(trace));
        AssertJson(Releases.ToJson(r5.ActualPeriod!)["extension"], $"[{converted}]");

        var nested = Converter.EncounterR4ToR5(R4With(new R4.Extension { Url = Trace, Extension = [trace] }));
        AssertJson(Releases.ToJson(nested.ActualPeriod!)["extension"], $$"""[{ "url": "{{Trace}}", "extension": [{{converted}}] }]""");
    }

    private static IEnumerable<TestCaseData> ChangesTheExampleLeavesOut()
    {
        // R5 made maxDosePerPeriod a list.
        yield return new TestCaseData(
            new R4.Extension
            {
                Url = Trace,
                ValueDosage = new R4.Dosage { MaxDosePerPeriod = new R4.Ratio { Numerator = new R4.Quantity { Value = 1 } } },
            },
            "valueDosage.maxDosePerPeriod").SetName("Dosage.maxDosePerPeriod");
        // R5 moved url to document.url.
        yield return new TestCaseData(
            new R4.Extension
            {
                Url = Trace,
                ValueRelatedArtifact = new R4.RelatedArtifact { Type = R4.RelatedArtifactTypeEnum.Documentation, Url = "https://example.org/doc" },
            },
            "valueRelatedArtifact.url").SetName("RelatedArtifact.url");
        // R5 deleted the Contributor datatype.
        yield return new TestCaseData(
            new R4.Extension { Url = Trace, ValueContributor = new R4.Contributor { Type = R4.ContributorTypeEnum.Author, Name = "Ann" } },
            "valueContributor").SetName("Contributor");
    }

    [TestCaseSource(nameof(ChangesTheExampleLeavesOut))]
    public void ChangesTheExampleLeavesOutFailToRead(R4.Extension extension, string rejected)
    {
        var error = Assert.Throws<JsonException>(() => Converter.EncounterR4ToR5(R4With(extension)));
        Assert.That(error!.Path, Is.EqualTo($"$.extension[0].{rejected}"));
    }

    [Test]
    public void AValueR5DidNotAffectGoesThrough()
    {
        var dosage = new R4.Extension { Url = Trace, ValueDosage = new R4.Dosage { Text = "1 tablet daily" } };

        var r5 = Converter.EncounterR4ToR5(R4With(dosage));

        Assert.That(r5.ActualPeriod!.Extension![0].ValueDosage!.Text, Is.EqualTo("1 tablet daily"));
    }

    [Test]
    public void ADatatypeThatItselfChangedStillHasToBeConverted()
    {
        // Converting extensions does not help: R5 SampledData has no `period` and requires intervalUnit.
        var sampled = new R4.SampledData { Origin = new R4.Quantity { Value = 0 }, Period = 10, Dimensions = 1 };
        Assert.That(() => Releases.As<R5.SampledData>(sampled), Throws.TypeOf<JsonException>().With.Message.Contains("'period'"));
    }

    private static void AssertJson(JsonNode? actual, string expected) =>
        Assert.That(JsonNode.DeepEquals(actual, JsonNode.Parse(expected)), Is.True, actual?.ToJsonString());
}

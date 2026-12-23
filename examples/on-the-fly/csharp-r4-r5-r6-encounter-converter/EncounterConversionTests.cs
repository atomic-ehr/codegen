using System.Text.Json.Nodes;
using NUnit.Framework;
using R4 = FhirTypes.Hl7FhirR4Core;
using R5 = FhirTypes.Hl7FhirR5Core;
using R6 = FhirTypes.Hl7FhirR6Core;

namespace EncounterConverter;

public class EncounterConversionTests
{
    private const string ActCode = "http://terminology.hl7.org/CodeSystem/v3-ActCode";

    private static R4.Encounter MakeR4() => new()
    {
        Id = "enc-1",
        Status = R4.EncounterStatusEnum.Finished,
        Class = new R4.Coding { System = ActCode, Code = "AMB" },
        Subject = new R4.ResourceReference { Reference = "Patient/pt-1" },
        Participant =
        [
            new R4.Encounter.EncounterParticipant
            {
                Individual = new R4.ResourceReference { Reference = "Practitioner/dr-smith" },
            },
        ],
        Period = new R4.Period { Start = "2026-03-01T09:00:00Z", End = "2026-03-01T09:30:00Z" },
        ReasonCode = [new R4.CodeableConcept { Text = "Follow-up" }],
        ReasonReference = [new R4.ResourceReference { Reference = "Condition/cond-1" }],
    };

    private static void AssertJson(object value, string expected) =>
        Assert.That(JsonNode.DeepEquals(Releases.ToJson(value), JsonNode.Parse(expected)), Is.True, value.ToString());

    // demo: migrating an Encounter across FHIR releases

    [Test]
    public void R4ToR5MapsTheStatusWrapsTheClassAndMovesRenamedElements()
    {
        var r5 = Converter.EncounterR4ToR5(MakeR4());

        AssertJson(r5, $$"""
            {
              "resourceType": "Encounter",
              "id": "enc-1",
              "status": "completed",
              "class": [{ "coding": [{ "system": "{{ActCode}}", "code": "AMB" }] }],
              "subject": { "reference": "Patient/pt-1" },
              "participant": [{ "actor": { "reference": "Practitioner/dr-smith" } }],
              "actualPeriod": { "start": "2026-03-01T09:00:00Z", "end": "2026-03-01T09:30:00Z" },
              "reason": [{ "value": [{ "concept": { "text": "Follow-up" } }, { "reference": { "reference": "Condition/cond-1" } }] }]
            }
            """);
    }

    [Test]
    public void ElementsTheExampleLeavesOutFailLoudlyInsteadOfBeingDropped()
    {
        var admitted = MakeR4();
        admitted.Hospitalization = new R4.Encounter.EncounterHospitalization();
        Assert.That(() => Converter.EncounterR4ToR5(admitted),
            Throws.TypeOf<NotImplementedException>().With.Message.Contains("hospitalization not implemented"));

        var identified = MakeR4();
        identified.Identifier = [new R4.Identifier { Value = "visit-1" }];
        Assert.That(() => Converter.EncounterR4ToR5(identified),
            Throws.TypeOf<NotImplementedException>().With.Message.Contains("identifier not implemented"));
    }

    [Test]
    public void ContainedResourcesFailLoudly()
    {
        var withContained = MakeR4();
        withContained.Contained = [MakeR4()];
        Assert.That(() => Converter.EncounterR4ToR5(withContained),
            Throws.TypeOf<NotImplementedException>().With.Message.Contains("contained not implemented"));
    }

    [Test]
    public void R5ToR6CarriesTheResourceOverUnchanged()
    {
        var r5 = Converter.EncounterR4ToR5(MakeR4());
        var r6 = Converter.EncounterR5ToR6(r5);

        Assert.That(r6, Is.TypeOf<R6.Encounter>());
        Assert.That(JsonNode.DeepEquals(Releases.ToJson(r6), Releases.ToJson(r5)), Is.True);
        Assert.That(Converter.EncounterR4ToR6(MakeR4()).ToString(), Is.EqualTo(r6.ToString()));
    }

    [Test]
    public void R5HasNoArrivedThePatientsArrivalGoesToSubjectStatus()
    {
        var arrived = MakeR4();
        arrived.Status = R4.EncounterStatusEnum.Arrived;
        var r5 = Converter.EncounterR4ToR5(arrived);

        Assert.That(r5.Status, Is.EqualTo(R5.EncounterStatusEnum.InDashProgress));
        Assert.That(r5.SubjectStatus!.Coding![0].Code, Is.EqualTo("arrived"));
    }

    // demo: errors an R4 -> R5 Encounter conversion has to resolve
    //
    // Assigning an R4 value to an R5 property does not compile (each release has its own classes and enums),
    // so these read R4-shaped JSON as R5, the way Releases.As does, and show what the reader rejects.

    private static void AssertRejected(string r5Json, string message) =>
        Assert.That(() => JsonSerializer.Deserialize<R5.Encounter>(r5Json, StrictOptions),
            Throws.TypeOf<JsonException>().With.Message.Contains(message));

    private static readonly JsonSerializerOptions StrictOptions = new(Helper.JsonSerializerOptions)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    [Test]
    public void AnR4StatusIsNotAnR5Code()
    {
        AssertRejected("""{ "status": "finished" }""", "Unknown EncounterStatusEnum code: finished");

        Assert.That(Converter.StatusR4ToR5(R4.EncounterStatusEnum.Finished), Is.EqualTo(R5.EncounterStatusEnum.Completed));
    }

    [Test]
    public void ReshapedAndRenamedElements()
    {
        // `class` went from one Coding to a list of CodeableConcept.
        AssertRejected("""{ "status": "completed", "class": { "code": "AMB" } }""", "$.class");
        // `period` is `actualPeriod` in R5.
        AssertRejected("""{ "status": "completed", "period": {} }""", "'period'");
        // `hospitalization` is `admission` in R5.
        AssertRejected("""{ "status": "completed", "hospitalization": {} }""", "'hospitalization'");
        // `participant.individual` is `participant.actor` in R5.
        AssertRejected("""{ "status": "completed", "participant": [{ "individual": {} }] }""", "'individual'");
        // `reasonCode` and `reasonReference` merged into `reason[].value`.
        AssertRejected("""{ "status": "completed", "reasonCode": [{}] }""", "'reasonCode'");
    }
}

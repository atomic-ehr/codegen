using System.Text.Json;
using NUnit.Framework;

namespace csharp
{
    // Bound codes are C# enums; in JSON they must be the FHIR code, e.g. "in-progress".
    [TestFixture]
    public class EnumJsonTests
    {
        [Test]
        public void ACodeIsWrittenAsTheFhirCode()
        {
            var encounter = new Encounter
            {
                Status = EncounterStatusEnum.InDashProgress,
                Class = new Coding { Code = "AMB" },
            };

            Assert.That(encounter.ToString(), Does.Contain("\"status\": \"in-progress\""));
        }

        [Test]
        public void AFhirCodeIsRead()
        {
            const string json = """{"resourceType":"Encounter","status":"in-progress","class":{"code":"AMB"}}""";

            var encounter = JsonSerializer.Deserialize<Encounter>(json, Helper.JsonSerializerOptions);

            Assert.That(encounter!.Status, Is.EqualTo(EncounterStatusEnum.InDashProgress));
        }

        [Test]
        public void AnUnknownCodeIsRejected()
        {
            const string json = """{"resourceType":"Encounter","status":"indashprogress","class":{"code":"AMB"}}""";

            var error = Assert.Throws<JsonException>(
                () => JsonSerializer.Deserialize<Encounter>(json, Helper.JsonSerializerOptions));
            Assert.That(error!.Message, Does.Contain("Unknown EncounterStatusEnum code: indashprogress"));
        }

        [Test]
        public void AnOptionalCodeRoundTrips()
        {
            var location = new Encounter.EncounterLocation
            {
                Location = new ResourceReference { Reference = "Location/1" },
                Status = EncounterLocationStatusEnum.Completed,
            };

            var json = JsonSerializer.Serialize(location, Helper.JsonSerializerOptions);
            var back = JsonSerializer.Deserialize<Encounter.EncounterLocation>(json, Helper.JsonSerializerOptions);

            Assert.That(json, Does.Contain("\"status\": \"completed\""));
            Assert.That(back!.Status, Is.EqualTo(EncounterLocationStatusEnum.Completed));
        }
    }
}

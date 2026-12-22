using System.Text.Json;
using NUnit.Framework;

namespace csharp
{
    // Bound codes are C# enums; in JSON they must be the FHIR code, e.g. "in-progress".
    [TestFixture]
    public class EnumJsonTests
    {
        [Test]
        public void ACodeIsWrittenAsTheEnumNameLowercased()
        {
            var encounter = new Encounter
            {
                Status = EncounterStatusEnum.InDashProgress,
                Class = new Coding { Code = "AMB" },
            };

            Assert.That(encounter.ToString(), Does.Contain("\"status\": \"indashprogress\""));
        }

        [Test]
        public void AFhirCodeCannotBeRead()
        {
            const string json = """{"resourceType":"Encounter","status":"in-progress","class":{"code":"AMB"}}""";

            Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<Encounter>(json, Helper.JsonSerializerOptions));
        }
    }
}

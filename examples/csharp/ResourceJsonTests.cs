using System.Text.Json;
using System.Text.Json.Nodes;
using NUnit.Framework;

namespace csharp
{
    // A resource in JSON carries its resourceType; Bundle.entry.resource and contained are declared
    // as Resource, yet hold a concrete resource.
    [TestFixture]
    public class ResourceJsonTests
    {
        private static Communication NewCommunication() => new()
        {
            Status = CommunicationStatusEnum.Completed,
            Sent = "2026-01-01",
        };

        private static JsonNode Write(object value) =>
            JsonNode.Parse(JsonSerializer.Serialize(value, Helper.JsonSerializerOptions))!;

        [Test]
        public void AResourceIsWrittenWithItsResourceTypeFirst()
        {
            var json = Write(NewCommunication()).AsObject();

            Assert.That(json.First().Key, Is.EqualTo("resourceType"));
            Assert.That(json["resourceType"]!.GetValue<string>(), Is.EqualTo("Communication"));
        }

        [Test]
        public void ABundleEntryResourceIsWrittenInFull()
        {
            var bundle = new Bundle
            {
                Type = BundleTypeEnum.Transaction,
                Entry =
                [
                    new Bundle.BundleEntry
                    {
                        Resource = NewCommunication(),
                        Request = new Bundle.BundleEntryRequest { Method = HttpverbEnum.POST, Url = "Communication" },
                    },
                ],
            };

            var json = Write(bundle);

            Assert.That(
                json["entry"]![0]!["resource"]!.ToJsonString(),
                Is.EqualTo("""{"resourceType":"Communication","sent":"2026-01-01","status":"completed"}"""));
            Assert.That(json["entry"]![0]!["request"]!["method"]!.GetValue<string>(), Is.EqualTo("POST"));
        }

        [Test]
        public void AContainedResourceIsWrittenInFull()
        {
            var patient = new Patient { Contained = [new Organization { Name = "Acme" }] };

            var json = Write(patient);

            Assert.That(json["contained"]![0]!.ToJsonString(), Is.EqualTo("""{"resourceType":"Organization","name":"Acme"}"""));
        }

        [Test]
        public void ABundleEntryResourceIsReadAsItsResourceType()
        {
            const string json = """
                {"resourceType":"Bundle","type":"searchset","entry":[
                  {"resource":{"id":"1","status":"completed","sent":"2026-01-01","resourceType":"Communication"}}]}
                """;

            var bundle = JsonSerializer.Deserialize<Bundle>(json, Helper.JsonSerializerOptions);

            var communication = (Communication)bundle!.Entry![0].Resource!;
            Assert.That(communication.Id, Is.EqualTo("1"));
            Assert.That(communication.Status, Is.EqualTo(CommunicationStatusEnum.Completed));
            Assert.That(communication.Sent, Is.EqualTo("2026-01-01"));
        }

        [Test]
        public void AContainedResourceIsReadAsItsResourceType()
        {
            const string json = """
                {"resourceType":"Patient","contained":[{"resourceType":"Organization","id":"org","name":"Acme"}]}
                """;

            var patient = JsonSerializer.Deserialize<Patient>(json, Helper.JsonSerializerOptions);

            Assert.That(((Organization)patient!.Contained![0]).Name, Is.EqualTo("Acme"));
        }

        [Test]
        public void AResourceOfUnknownTypeIsRejected()
        {
            const string json = """{"resourceType":"Unicorn","id":"1"}""";

            var error = Assert.Throws<JsonException>(
                () => JsonSerializer.Deserialize<Resource>(json, Helper.JsonSerializerOptions));
            Assert.That(error!.Message, Does.Contain("Unknown Resource resourceType: Unicorn"));
        }
    }
}

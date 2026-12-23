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
        public void AResourceIsWrittenWithoutResourceType()
        {
            var json = Write(NewCommunication());

            Assert.That(json["resourceType"], Is.Null);
        }

        [Test]
        public void ABundleEntryResourceIsWrittenEmpty()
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

            Assert.That(json["entry"]![0]!["resource"]!.ToJsonString(), Is.EqualTo("{}"));
        }

        [Test]
        public void AContainedResourceIsWrittenEmpty()
        {
            var patient = new Patient { Contained = [new Organization { Name = "Acme" }] };

            var json = Write(patient);

            Assert.That(json["contained"]![0]!.ToJsonString(), Is.EqualTo("{}"));
        }

        [Test]
        public void ABundleEntryResourceIsReadAsAPlainResource()
        {
            const string json = """
                {"resourceType":"Bundle","type":"searchset","entry":[
                  {"resource":{"resourceType":"Communication","id":"1","status":"completed","sent":"2026-01-01"}}]}
                """;

            var bundle = JsonSerializer.Deserialize<Bundle>(json, Helper.JsonSerializerOptions);

            var resource = bundle!.Entry![0].Resource!;
            Assert.That(resource.GetType(), Is.EqualTo(typeof(Resource)));
            Assert.That(resource.Id, Is.EqualTo("1"));
        }

        [Test]
        public void AContainedResourceIsReadAsAPlainResource()
        {
            const string json = """
                {"resourceType":"Patient","contained":[{"resourceType":"Organization","id":"org","name":"Acme"}]}
                """;

            var patient = JsonSerializer.Deserialize<Patient>(json, Helper.JsonSerializerOptions);

            Assert.That(patient!.Contained![0].GetType(), Is.EqualTo(typeof(Resource)));
        }
    }
}

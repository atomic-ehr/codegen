using System.Text.Json.Nodes;

namespace EncounterConverter;

// Every element carries `Extension`, and `Extension` inlines every `value[x]` variant, so even a datatype R5
// left alone (Period, Reference, ...) can hold one R5 changed. Each release also has its own classes: an R4
// Period is never an R5 Period. This class moves a value across by writing it as FHIR JSON, converting the
// extension values that changed, and reading the result as the target class. The reader rejects unknown
// elements and unknown codes, so whatever is not converted here throws a JsonException.
public static class Releases
{
    private static readonly JsonSerializerOptions Strict = new(Helper.JsonSerializerOptions)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    /// <summary>FHIR JSON of a value, written as its own class.</summary>
    public static JsonObject ToJson(object value) =>
        JsonSerializer.SerializeToNode(value, value.GetType(), Helper.JsonSerializerOptions)!.AsObject();

    /// <summary>Read the JSON of a value from another release as <typeparamref name="T"/>, as it is.</summary>
    public static T As<T>(object value) => JsonSerializer.Deserialize<T>(ToJson(value), Strict)!;

    /// <summary>Convert an R4 datatype to its R5 class <typeparamref name="T"/>, including extension values at
    /// any depth.</summary>
    /// <exception cref="JsonException">The value holds something R5 changed that is not converted here.</exception>
    public static T ToR5<T>(object value) => JsonSerializer.Deserialize<T>(Walk(ToJson(value)), Strict)!;

    private static JsonNode Walk(JsonNode node)
    {
        switch (node)
        {
            case JsonArray array:
                foreach (var item in array) Walk(item!);
                break;
            case JsonObject obj:
                foreach (var (_, value) in obj) Walk(value!);
                if (obj["valueSampledData"] is JsonObject sampled) UpgradeSampledData(sampled);
                break;
        }
        return node;
    }

    // R4 `period` is the number of milliseconds between samples; R5 states the unit explicitly.
    private static void UpgradeSampledData(JsonObject sampled)
    {
        if (sampled.Remove("period", out var period)) sampled["interval"] = period;
        sampled["intervalUnit"] = "ms";
    }
}

using System.ComponentModel;
using System.Reflection;

namespace CSharpSDK;

/// <summary>Reads and writes a bound-code enum as its FHIR code, the value of its [Description].</summary>
public class FhirCodeEnumConverter : JsonConverterFactory
{
    public override bool CanConvert(Type typeToConvert) => typeToConvert.IsEnum;

    public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>
        (JsonConverter)Activator.CreateInstance(typeof(CodeConverter<>).MakeGenericType(typeToConvert))!;

    private class CodeConverter<T> : JsonConverter<T> where T : struct, Enum
    {
        private static readonly Dictionary<T, string> Codes = Enum.GetValues<T>().ToDictionary(
            value => value,
            value => typeof(T).GetField(value.ToString())!.GetCustomAttribute<DescriptionAttribute>()?.Description
                ?? value.ToString());

        private static readonly Dictionary<string, T> Values = Codes.ToDictionary(pair => pair.Value, pair => pair.Key);

        public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            var code = reader.TokenType == JsonTokenType.String ? reader.GetString() : null;
            if (code != null && Values.TryGetValue(code, out var value)) return value;
            throw new JsonException($"Unknown {typeof(T).Name} code: {code}");
        }

        public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) =>
            writer.WriteStringValue(Codes[value]);
    }
}

/// <summary>
/// Reads and writes a value declared as an abstract resource (Bundle.entry.resource, contained, ...)
/// as the concrete resource its resourceType names.
/// </summary>
public class FhirResourceConverter : JsonConverterFactory
{
    public override bool CanConvert(Type typeToConvert) =>
        ResourceDictionary.Map.Keys.Any(type => type != typeToConvert && typeToConvert.IsAssignableFrom(type));

    public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>
        (JsonConverter)Activator.CreateInstance(typeof(ResourceConverter<>).MakeGenericType(typeToConvert))!;

    private class ResourceConverter<T> : JsonConverter<T> where T : class
    {
        // Each core release has its own Resource, so only this release's resources are candidates.
        private static readonly Dictionary<string, Type> Types = ResourceDictionary.Map
            .Where(pair => pair.Key != typeof(T) && typeof(T).IsAssignableFrom(pair.Key))
            .ToDictionary(pair => pair.Value, pair => pair.Key);

        public override T? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            using var document = JsonDocument.ParseValue(ref reader);
            var root = document.RootElement;
            var resourceType = root.ValueKind == JsonValueKind.Object && root.TryGetProperty("resourceType", out var property)
                ? property.GetString()
                : null;
            if (resourceType == null || !Types.TryGetValue(resourceType, out var type))
                throw new JsonException($"Unknown {typeof(T).Name} resourceType: {resourceType}");
            return (T?)root.Deserialize(type, options);
        }

        public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options)
        {
            if (value.GetType() == typeof(T))
                throw new JsonException($"{typeof(T).Name} is abstract: only a concrete resource can be written");
            JsonSerializer.Serialize(writer, value, value.GetType(), options);
        }
    }
}

public class Helper
{
    public static readonly JsonSerializerOptions JsonSerializerOptions = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new FhirCodeEnumConverter(), new FhirResourceConverter() },
        WriteIndented = true
    };

    public static readonly Dictionary<Type, string> ResourceMap = ResourceDictionary.Map;
}

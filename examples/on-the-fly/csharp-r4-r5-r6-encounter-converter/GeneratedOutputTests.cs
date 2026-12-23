using System.Reflection;
using NUnit.Framework;
using R4 = FhirTypes.Hl7FhirR4Core;
using R5 = FhirTypes.Hl7FhirR5Core;
using R6 = FhirTypes.Hl7FhirR6Core;

namespace EncounterConverter;

// The generated tree is gitignored, so these tests record what differs by release.
public class GeneratedOutputTests
{
    private static string[] Codes<T>() where T : struct, Enum =>
        Enum.GetValues<T>()
            .Select(value => typeof(T).GetField(value.ToString())!.GetCustomAttribute<System.ComponentModel.DescriptionAttribute>()!.Description)
            .ToArray();

    [Test]
    public void TheStatusBindingByRelease()
    {
        string[] r5Statuses =
        [
            "planned", "in-progress", "on-hold", "discharged", "completed", "cancelled", "discontinued",
            "entered-in-error", "unknown",
        ];
        Assert.That(Codes<R4.EncounterStatusEnum>(), Is.EqualTo(new[]
        {
            "planned", "arrived", "triaged", "in-progress", "onleave", "finished", "cancelled", "entered-in-error",
            "unknown",
        }));
        Assert.That(Codes<R5.EncounterStatusEnum>(), Is.EqualTo(r5Statuses));
        Assert.That(Codes<R6.EncounterStatusEnum>(), Is.EqualTo(r5Statuses));
    }

    [Test]
    public void TheClassElementByRelease()
    {
        // C# binds only required value sets to enums; class is extensible in R5, so it stays CodeableConcept.
        Assert.That(typeof(R4.Encounter).GetProperty("Class")!.PropertyType, Is.EqualTo(typeof(R4.Coding)));
        Assert.That(typeof(R5.Encounter).GetProperty("Class")!.PropertyType, Is.EqualTo(typeof(R5.CodeableConcept[])));
        Assert.That(typeof(R6.Encounter).GetProperty("Class")!.PropertyType, Is.EqualTo(typeof(R6.CodeableConcept[])));
    }

    [TestCase(typeof(R4.Encounter), "Period", typeof(R4.Period))]
    [TestCase(typeof(R5.Encounter), "ActualPeriod", typeof(R5.Period))]
    [TestCase(typeof(R6.Encounter), "ActualPeriod", typeof(R6.Period))]
    public void EveryTypeIsBuiltFromItsOwnRelease(Type encounter, string period, Type expected)
    {
        Assert.That(Nullable.GetUnderlyingType(encounter.GetProperty(period)!.PropertyType) ?? encounter.GetProperty(period)!.PropertyType,
            Is.EqualTo(expected));
        Assert.That(encounter.GetProperty("Extension")!.PropertyType.GetElementType()!.Namespace, Is.EqualTo(encounter.Namespace));
    }

    [Test]
    public void TheRestClientIsLeftOutBecauseItIsBoundToOneRelease()
    {
        Assert.That(typeof(Helper).Assembly.GetType("CSharpSDK.Client.Client"), Is.Null);
    }

    [Test]
    public void OneResourceDictionaryCoversEveryRelease()
    {
        Assert.That(FhirTypes.ResourceDictionary.Map[typeof(R4.Encounter)], Is.EqualTo("Encounter"));
        Assert.That(FhirTypes.ResourceDictionary.Map[typeof(R5.Encounter)], Is.EqualTo("Encounter"));
        Assert.That(FhirTypes.ResourceDictionary.Map[typeof(R6.Encounter)], Is.EqualTo("Encounter"));
    }
}

using R4 = FhirTypes.Hl7FhirR4Core;
using R5 = FhirTypes.Hl7FhirR5Core;
using R6 = FhirTypes.Hl7FhirR6Core;

namespace EncounterConverter;

public static class Converter
{
    /// <summary>R4 -> R5 Encounter status, after HL7's R4 -> R5 ConceptMap.</summary>
    /// <remarks>The project turns CS8509 into an error, so a missing R4 code fails to compile.</remarks>
    public static R5.EncounterStatusEnum StatusR4ToR5(R4.EncounterStatusEnum status) => status switch
    {
        R4.EncounterStatusEnum.Planned => R5.EncounterStatusEnum.Planned,
        R4.EncounterStatusEnum.Arrived
            or R4.EncounterStatusEnum.Triaged
            or R4.EncounterStatusEnum.InDashProgress => R5.EncounterStatusEnum.InDashProgress,
        R4.EncounterStatusEnum.Onleave => R5.EncounterStatusEnum.OnDashHold,
        R4.EncounterStatusEnum.Finished => R5.EncounterStatusEnum.Completed,
        R4.EncounterStatusEnum.Cancelled => R5.EncounterStatusEnum.Cancelled,
        R4.EncounterStatusEnum.EnteredDashInDashError => R5.EncounterStatusEnum.EnteredDashInDashError,
        R4.EncounterStatusEnum.Unknown => R5.EncounterStatusEnum.Unknown,
    };

    private static readonly HashSet<string> SupportedElements =
    [
        "resourceType", "id", "status", "class", "subject", "period", "participant", "reasonCode", "reasonReference", "extension",
    ];

    private const string SubjectStatusSystem = "http://terminology.hl7.org/CodeSystem/encounter-subject-status";

    /// <summary>R4 -> R5 Encounter: the status table, class into a list, two renames and the reason merge.</summary>
    public static R5.Encounter EncounterR4ToR5(R4.Encounter src)
    {
        foreach (var (element, _) in Releases.ToJson(src))
        {
            if (!SupportedElements.Contains(element))
                throw new NotImplementedException($"R4 -> R5 Encounter: {element} not implemented");
        }

        // R4 input:
        //   reasonCode: [{ text: "Follow-up visit" }]
        //   reasonReference: [{ reference: "Condition/cond-1" }]
        // R5 reasons (used below as reason: [{ value: reasons }]):
        //   [{ concept: { text: "Follow-up visit" } }, { reference: { reference: "Condition/cond-1" } }]
        R5.CodeableReference[] reasons =
        [
            .. (src.ReasonCode ?? []).Select(c => new R5.CodeableReference { Concept = Releases.ToR5<R5.CodeableConcept>(c) }),
            .. (src.ReasonReference ?? []).Select(r => new R5.CodeableReference { Reference = Releases.ToR5<R5.ResourceReference>(r) }),
        ];

        // "arrived" and "triaged" describe the patient; R5 keeps them in subjectStatus.
        var subjectStatus = src.Status switch
        {
            R4.EncounterStatusEnum.Arrived => "arrived",
            R4.EncounterStatusEnum.Triaged => "triaged",
            _ => null,
        };

        return new R5.Encounter
        {
            Id = src.Id,
            Extension = src.Extension?.Select(Releases.ToR5<R5.Extension>).ToArray(),
            Status = StatusR4ToR5(src.Status),
            SubjectStatus = subjectStatus is null
                ? null
                : new R5.CodeableConcept { Coding = [new R5.Coding { System = SubjectStatusSystem, Code = subjectStatus }] },
            Class = [new R5.CodeableConcept { Coding = [Releases.ToR5<R5.Coding>(src.Class)] }],
            Subject = src.Subject is null ? null : Releases.ToR5<R5.ResourceReference>(src.Subject),
            ActualPeriod = src.Period is null ? null : Releases.ToR5<R5.Period>(src.Period),
            Participant = src.Participant?.Select(ParticipantR4ToR5).ToArray(),
            Reason = reasons.Length == 0 ? null : [new R5.Encounter.EncounterReason { Value = reasons }],
        };
    }

    // `individual` became `actor`; everything else carries over.
    private static R5.Encounter.EncounterParticipant ParticipantR4ToR5(R4.Encounter.EncounterParticipant src)
    {
        var json = Releases.ToJson(src);
        json.Remove("individual");
        var participant = Releases.ToR5<R5.Encounter.EncounterParticipant>(json);
        if (src.Individual is not null) participant.Actor = Releases.ToR5<R5.ResourceReference>(src.Individual);
        return participant;
    }

    /// <summary>R5 -> R6: Encounter only widened the targets `basedOn` may reference, so the JSON carries over
    /// as is.</summary>
    public static R6.Encounter EncounterR5ToR6(R5.Encounter src) => Releases.As<R6.Encounter>(src);

    public static R6.Encounter EncounterR4ToR6(R4.Encounter src) => EncounterR5ToR6(EncounterR4ToR5(src));
}

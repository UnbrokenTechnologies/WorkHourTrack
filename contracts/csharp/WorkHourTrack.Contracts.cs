using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace WorkHourTrack.Contracts;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EmployeeRole
{
    [JsonStringEnumMemberName("admin")] Admin,
    [JsonStringEnumMemberName("manager")] Manager,
    [JsonStringEnumMemberName("employee")] Employee
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EmployeeStatus
{
    [JsonStringEnumMemberName("invited")] Invited,
    [JsonStringEnumMemberName("active")] Active,
    [JsonStringEnumMemberName("suspended")] Suspended,
    [JsonStringEnumMemberName("offboarded")] Offboarded
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum WorkSessionStatus
{
    [JsonStringEnumMemberName("open")] Open,
    [JsonStringEnumMemberName("on_break")] OnBreak,
    [JsonStringEnumMemberName("closed")] Closed,
    [JsonStringEnumMemberName("needs_review")] NeedsReview,
    [JsonStringEnumMemberName("corrected")] Corrected
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SessionSource
{
    [JsonStringEnumMemberName("desktop")] Desktop,
    [JsonStringEnumMemberName("web_fallback")] WebFallback,
    [JsonStringEnumMemberName("correction")] Correction
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum BreakType
{
    [JsonStringEnumMemberName("scheduled")] Scheduled,
    [JsonStringEnumMemberName("unscheduled")] Unscheduled,
    [JsonStringEnumMemberName("fallback")] Fallback
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AttendanceEventKind
{
    [JsonStringEnumMemberName("check_in")] CheckIn,
    [JsonStringEnumMemberName("start_break")] StartBreak,
    [JsonStringEnumMemberName("end_break")] EndBreak,
    [JsonStringEnumMemberName("check_out")] CheckOut,
    [JsonStringEnumMemberName("web_fallback_checkout")] WebFallbackCheckout
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MonitoringScope
{
    [JsonStringEnumMemberName("activity")] Activity,
    [JsonStringEnumMemberName("website")] Website,
    [JsonStringEnumMemberName("screenshot")] Screenshot
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum ActivityState
{
    [JsonStringEnumMemberName("active")] Active,
    [JsonStringEnumMemberName("idle")] Idle
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum UsageRuleKind
{
    [JsonStringEnumMemberName("app")] App,
    [JsonStringEnumMemberName("domain")] Domain
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum UsageCategory
{
    [JsonStringEnumMemberName("productive")] Productive,
    [JsonStringEnumMemberName("neutral")] Neutral,
    [JsonStringEnumMemberName("non_work")] NonWork,
    [JsonStringEnumMemberName("unclassified")] Unclassified
}

public sealed record CheckInRequest(
    [property: JsonPropertyName("event_id")] Guid EventId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("sequence")] long Sequence,
    [property: JsonPropertyName("client_time")] DateTimeOffset ClientTime
);

public sealed record BreakTransitionRequest(
    [property: JsonPropertyName("event_id")] Guid EventId,
    [property: JsonPropertyName("session_id")] Guid SessionId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("sequence")] long Sequence,
    [property: JsonPropertyName("client_time")] DateTimeOffset ClientTime,
    [property: JsonPropertyName("break_type")] BreakType? BreakType = null
);

public sealed record CheckOutRequest(
    [property: JsonPropertyName("event_id")] Guid EventId,
    [property: JsonPropertyName("session_id")] Guid SessionId,
    [property: JsonPropertyName("device_id")] Guid? DeviceId,
    [property: JsonPropertyName("sequence")] long Sequence,
    [property: JsonPropertyName("client_time")] DateTimeOffset ClientTime,
    [property: JsonPropertyName("source")] SessionSource Source,
    [property: JsonPropertyName("fallback_reason")] string? FallbackReason = null
);

public sealed record StartMonitoringRequest(
    [property: JsonPropertyName("request_id")] Guid RequestId,
    [property: JsonPropertyName("session_id")] Guid SessionId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("policy_id")] Guid PolicyId,
    [property: JsonPropertyName("scopes")] IReadOnlyList<MonitoringScope> Scopes
);

public sealed record RenewAuthorizationRequest(
    [property: JsonPropertyName("request_id")] Guid RequestId,
    [property: JsonPropertyName("period_id")] Guid PeriodId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("sequence")] long Sequence
);

public sealed record StopMonitoringRequest(
    [property: JsonPropertyName("request_id")] Guid RequestId,
    [property: JsonPropertyName("period_id")] Guid PeriodId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("stop_reason")] string StopReason
);

public sealed record ActivityIntervalInput(
    [property: JsonPropertyName("source_event_id")] Guid SourceEventId,
    [property: JsonPropertyName("started_at")] DateTimeOffset StartedAt,
    [property: JsonPropertyName("ended_at")] DateTimeOffset EndedAt,
    [property: JsonPropertyName("activity_state")] ActivityState ActivityState,
    [property: JsonPropertyName("app_identifier")] string? AppIdentifier,
    [property: JsonPropertyName("domain_hostname")] string? DomainHostname
);

public sealed record IngestActivityBatchRequest(
    [property: JsonPropertyName("request_id")] Guid RequestId,
    [property: JsonPropertyName("period_id")] Guid PeriodId,
    [property: JsonPropertyName("device_id")] Guid DeviceId,
    [property: JsonPropertyName("sequence")] long Sequence,
    [property: JsonPropertyName("intervals")] IReadOnlyList<ActivityIntervalInput> Intervals
);

public sealed record StructuredError(
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("message")] string Message,
    [property: JsonPropertyName("request_id")] string RequestId,
    [property: JsonPropertyName("details")] Dictionary<string, object>? Details = null
);

public sealed record NativeDomainActivityEvent(
    [property: JsonPropertyName("type")] string Type,
    [property: JsonPropertyName("request_id")] Guid RequestId,
    [property: JsonPropertyName("profile_token")] string ProfileToken,
    [property: JsonPropertyName("session_id")] Guid SessionId,
    [property: JsonPropertyName("hostname")] string? Hostname,
    [property: JsonPropertyName("is_browser_focused")] bool IsBrowserFocused,
    [property: JsonPropertyName("is_incognito")] bool IsIncognito,
    [property: JsonPropertyName("observed_at")] DateTimeOffset ObservedAt
);

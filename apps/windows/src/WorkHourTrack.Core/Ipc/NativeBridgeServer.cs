using System.IO.Pipes;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using WorkHourTrack.Core.Clock;

namespace WorkHourTrack.Core.Ipc;

public sealed class NativeBridgeMessage
{
    [JsonPropertyName("type")] public string Type { get; set; } = "";
    [JsonPropertyName("request_id")] public Guid RequestId { get; set; }
    [JsonPropertyName("browser")] public string? Browser { get; set; }
    [JsonPropertyName("profile_token")] public string? ProfileToken { get; set; }
    [JsonPropertyName("challenge")] public string? Challenge { get; set; }
    [JsonPropertyName("challenge_hmac")] public string? ChallengeHmac { get; set; }
    [JsonPropertyName("session_id")] public Guid? SessionId { get; set; }
    [JsonPropertyName("hostname")] public string? Hostname { get; set; }
    [JsonPropertyName("is_browser_focused")] public bool IsBrowserFocused { get; set; }
    [JsonPropertyName("is_incognito")] public bool IsIncognito { get; set; }
    [JsonPropertyName("observed_at")] public DateTimeOffset? ObservedAt { get; set; }
    [JsonPropertyName("sent_at")] public DateTimeOffset? SentAt { get; set; }
}

/// <summary>
/// Named-pipe IPC server inside the running Windows desktop app.
/// Pairs browser profiles via short-lived HMAC challenge and validates active domain events.
/// Never starts monitoring on its own.
/// </summary>
public sealed class NativeBridgeServer : IDisposable
{
    private readonly IClock _clock;
    private readonly string _pipeName;
    private readonly CancellationTokenSource _cts = new();
    private readonly Dictionary<string, (string Challenge, DateTimeOffset ExpiresAt)> _pendingChallenges = new();
    private readonly HashSet<string> _pairedProfiles = new();
    private readonly object _gate = new();

    private string _monitoringState = "stopped";
    private bool _websiteScopeEnabled;
    private Guid? _activeSessionId;
    private string[] _permittedHosts = [];
    private string? _latestVerifiedDomain;
    private DateTimeOffset? _latestDomainObservedAt;

    public NativeBridgeServer(IClock clock, string? pipeName = null)
    {
        _clock = clock;
        var sid = WindowsIdentity.GetCurrent().User?.Value ?? "default";
        _pipeName = pipeName ?? $"WorkHourTrackBridge_{sid}";
    }

    public string PipeName => _pipeName;

    public void UpdateMonitoringContext(
        string monitoringState,
        bool websiteScopeEnabled,
        Guid? activeSessionId,
        IEnumerable<string> permittedHosts)
    {
        lock (_gate)
        {
            _monitoringState = monitoringState;
            _websiteScopeEnabled = websiteScopeEnabled;
            _activeSessionId = activeSessionId;
            _permittedHosts = permittedHosts.Select(h => h.ToLowerInvariant()).Distinct().ToArray();
            if (monitoringState != "active" || !websiteScopeEnabled)
            {
                _latestVerifiedDomain = null;
                _latestDomainObservedAt = null;
            }
        }
    }

    public string? GetFreshVerifiedDomain(TimeSpan maxAge)
    {
        lock (_gate)
        {
            if (_monitoringState != "active" || !_websiteScopeEnabled || _latestVerifiedDomain is null || _latestDomainObservedAt is null)
            {
                return null;
            }
            if (_clock.UtcNow - _latestDomainObservedAt.Value > maxAge)
            {
                return null;
            }
            return _latestVerifiedDomain;
        }
    }

    public void Start()
    {
        _ = Task.Run(ListenLoopAsync);
    }

    private async Task ListenLoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(
                    _pipeName,
                    PipeDirection.InOut,
                    NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(_cts.Token);
                using var reader = new StreamReader(server, Encoding.UTF8, leaveOpen: true);
                await using var writer = new StreamWriter(server, Encoding.UTF8, leaveOpen: true) { AutoFlush = true };

                var line = await reader.ReadLineAsync(_cts.Token);
                if (!string.IsNullOrWhiteSpace(line))
                {
                    var responseJson = ProcessJsonMessage(line);
                    await writer.WriteLineAsync(responseJson);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(200);
            }
        }
    }

    public string ProcessJsonMessage(string rawJson)
    {
        NativeBridgeMessage? msg;
        try
        {
            msg = JsonSerializer.Deserialize<NativeBridgeMessage>(rawJson);
        }
        catch
        {
            return JsonSerializer.Serialize(new { ok = false, error = "invalid_json" });
        }

        if (msg is null || string.IsNullOrWhiteSpace(msg.ProfileToken))
        {
            return JsonSerializer.Serialize(new { ok = false, error = "missing_profile_token" });
        }

        var now = _clock.UtcNow;

        switch (msg.Type)
        {
            case "pairing_challenge_request":
            {
                var challenge = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
                var expiresAt = now.AddSeconds(60);
                lock (_gate)
                {
                    _pendingChallenges[msg.ProfileToken] = (challenge, expiresAt);
                }
                return JsonSerializer.Serialize(new
                {
                    type = "pairing_challenge_response",
                    request_id = msg.RequestId,
                    ok = true,
                    challenge,
                    expires_at = expiresAt,
                });
            }

            case "pairing_complete_request":
            {
                lock (_gate)
                {
                    if (!_pendingChallenges.TryGetValue(msg.ProfileToken, out var entry) ||
                        entry.ExpiresAt < now ||
                        entry.Challenge != msg.Challenge)
                    {
                        return JsonSerializer.Serialize(new
                        {
                            type = "pairing_complete_response",
                            request_id = msg.RequestId,
                            ok = false,
                            paired = false,
                            monitoring_state = _monitoringState,
                            permitted_hosts = _permittedHosts,
                            error = "challenge_expired_or_invalid",
                        });
                    }
                    // Verify HMAC-SHA256(profile_token, challenge)
                    using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(msg.ProfileToken));
                    var expected = Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(entry.Challenge))).ToLowerInvariant();
                    if (!CryptographicOperations.FixedTimeEquals(
                            Encoding.ASCII.GetBytes(expected),
                            Encoding.ASCII.GetBytes((msg.ChallengeHmac ?? "").ToLowerInvariant())))
                    {
                        return JsonSerializer.Serialize(new
                        {
                            type = "pairing_complete_response",
                            request_id = msg.RequestId,
                            ok = false,
                            paired = false,
                            monitoring_state = _monitoringState,
                            permitted_hosts = _permittedHosts,
                            error = "invalid_hmac",
                        });
                    }
                    _pendingChallenges.Remove(msg.ProfileToken);
                    _pairedProfiles.Add(msg.ProfileToken);
                    return JsonSerializer.Serialize(new
                    {
                        type = "pairing_complete_response",
                        request_id = msg.RequestId,
                        ok = true,
                        paired = true,
                        monitoring_state = _monitoringState,
                        session_id = _activeSessionId,
                        permitted_hosts = _permittedHosts,
                    });
                }
            }

            case "status_query":
            {
                lock (_gate)
                {
                    return JsonSerializer.Serialize(new
                    {
                        type = "status_update",
                        request_id = msg.RequestId,
                        ok = true,
                        paired = _pairedProfiles.Contains(msg.ProfileToken),
                        monitoring_state = _monitoringState,
                        website_scope_enabled = _websiteScopeEnabled,
                        session_id = _activeSessionId,
                        permitted_hosts = _permittedHosts,
                    });
                }
            }

            case "domain_activity":
            {
                lock (_gate)
                {
                    if (!_pairedProfiles.Contains(msg.ProfileToken))
                    {
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = "unpaired_profile", monitoring_state = _monitoringState });
                    }
                    if (_monitoringState != "active" || !_websiteScopeEnabled || _activeSessionId is null)
                    {
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = "monitoring_inactive", monitoring_state = _monitoringState });
                    }
                    if (msg.SessionId != _activeSessionId)
                    {
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = "session_mismatch", monitoring_state = _monitoringState });
                    }
                    if (msg.IsIncognito || !msg.IsBrowserFocused)
                    {
                        _latestVerifiedDomain = null;
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = msg.IsIncognito ? "incognito_excluded" : "browser_unfocused", monitoring_state = _monitoringState });
                    }
                    if (msg.ObservedAt is null || Math.Abs((now - msg.ObservedAt.Value).TotalSeconds) > 30)
                    {
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = "stale_event", monitoring_state = _monitoringState });
                    }

                    // Accept strictly lowercase hostname in permittedHosts (or null for unidentified browser tab)
                    var host = msg.Hostname?.Trim().ToLowerInvariant();
                    if (host is not null && (host.Contains('/') || host.Contains(':') || host.Contains('?') || !_permittedHosts.Contains(host)))
                    {
                        _latestVerifiedDomain = null;
                        return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = false, reason = "unapproved_hostname", monitoring_state = _monitoringState });
                    }

                    _latestVerifiedDomain = host;
                    _latestDomainObservedAt = msg.ObservedAt.Value;
                    return JsonSerializer.Serialize(new { type = "domain_activity_ack", request_id = msg.RequestId, accepted = true, monitoring_state = _monitoringState });
                }
            }

            case "disconnect":
            {
                lock (_gate)
                {
                    _pairedProfiles.Remove(msg.ProfileToken);
                    _latestVerifiedDomain = null;
                }
                return JsonSerializer.Serialize(new { type = "disconnect_ack", request_id = msg.RequestId, ok = true, paired = false });
            }

            default:
                return JsonSerializer.Serialize(new { ok = false, error = "unknown_message_type" });
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _cts.Dispose();
    }
}

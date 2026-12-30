using WorkHourTrack.Contracts;
using WorkHourTrack.Core.Networking;
using WorkHourTrack.Core.Services;

namespace WorkHourTrack.Desktop.Services;

public sealed class SupabaseMonitoringTransport : IMonitoringTransport
{
    private readonly SupabaseApiClient _api;

    public SupabaseMonitoringTransport(SupabaseApiClient api)
    {
        _api = api;
    }

    public async Task<bool> RenewAuthorizationAsync(Guid periodId, Guid deviceId, long sequence, CancellationToken ct)
    {
        var req = new RenewAuthorizationRequest(Guid.NewGuid(), periodId, deviceId, sequence);
        var (ok, _, _) = await _api.CallRpcAsync("renew_authorization", new { p_payload = req }, ct);
        return ok;
    }

    public async Task<bool> StopMonitoringAsync(Guid periodId, Guid deviceId, string reason, CancellationToken ct)
    {
        var req = new StopMonitoringRequest(Guid.NewGuid(), periodId, deviceId, reason);
        var (ok, _, _) = await _api.CallRpcAsync("stop_monitoring", new { p_payload = req }, ct);
        return ok;
    }

    public async Task<bool> IngestActivityBatchAsync(
        Guid periodId, Guid deviceId, long sequence, IReadOnlyList<ActivityIntervalInput> intervals, CancellationToken ct)
    {
        var req = new IngestActivityBatchRequest(Guid.NewGuid(), periodId, deviceId, sequence, intervals);
        var (ok, _, _) = await _api.CallRpcAsync("ingest_activity_batch", new { p_payload = req }, ct);
        return ok;
    }
}

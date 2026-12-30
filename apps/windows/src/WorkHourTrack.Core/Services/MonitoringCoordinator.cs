using WorkHourTrack.Contracts;
using WorkHourTrack.Core.Clock;
using WorkHourTrack.Core.Ipc;
using WorkHourTrack.Core.Monitoring;

namespace WorkHourTrack.Core.Services;

public interface IMonitoringTransport
{
    Task<bool> RenewAuthorizationAsync(Guid periodId, Guid deviceId, long sequence, CancellationToken ct);
    Task<bool> StopMonitoringAsync(Guid periodId, Guid deviceId, string reason, CancellationToken ct);
    Task<bool> IngestActivityBatchAsync(Guid periodId, Guid deviceId, long sequence, IReadOnlyList<ActivityIntervalInput> intervals, CancellationToken ct);
}

/// <summary>
/// Manages active monitoring state, 15s heartbeat renewal (30s hard expiry),
/// interval splitting on focus/idle changes, and immediate fail-closed stop + buffer discard.
/// Never starts monitoring automatically at boot or after a crash.
/// </summary>
public sealed class MonitoringCoordinator
{
    private readonly IClock _clock;
    private readonly IdleDetector _idleDetector;
    private readonly ForegroundAppResolver _appResolver;
    private readonly NativeBridgeServer _bridge;
    private readonly IMonitoringTransport _transport;

    private readonly List<ActivityIntervalInput> _pendingIntervals = [];
    private readonly object _gate = new();

    private Guid? _activePeriodId;
    private Guid? _activeSessionId;
    private Guid? _activeDeviceId;
    private DateTimeOffset _authorizationExpiry;
    private DateTimeOffset _lastRenewalAttempt;
    private long _sequence;

    private DateTimeOffset? _currentSliceStart;
    private ActivityState _currentState = ActivityState.Active;
    private string? _currentAppId;
    private string? _currentDomain;

    private byte[]? _stagedScreenshotBytes;
    private string? _stagedScreenshotAppId;
    private DateTimeOffset? _stagedScreenshotDiscardDeadline;

    public bool IsMonitoringActive { get { lock (_gate) return _activePeriodId is not null; } }
    public int PendingIntervalCount { get { lock (_gate) return _pendingIntervals.Count; } }
    public bool HasStagedScreenshot { get { lock (_gate) return _stagedScreenshotBytes is not null; } }
    public string? LastStopReason { get; private set; }

    public MonitoringCoordinator(
        IClock clock,
        IdleDetector idleDetector,
        ForegroundAppResolver appResolver,
        NativeBridgeServer bridge,
        IMonitoringTransport transport)
    {
        _clock = clock;
        _idleDetector = idleDetector;
        _appResolver = appResolver;
        _bridge = bridge;
        _transport = transport;
    }

    public void BeginAuthorizedPeriod(
        Guid periodId,
        Guid sessionId,
        Guid deviceId,
        DateTimeOffset authorizationExpiry,
        bool websiteScopeEnabled,
        IEnumerable<string> permittedHosts)
    {
        lock (_gate)
        {
            var now = _clock.UtcNow;
            _activePeriodId = periodId;
            _activeSessionId = sessionId;
            _activeDeviceId = deviceId;
            _authorizationExpiry = authorizationExpiry;
            _lastRenewalAttempt = now;
            _sequence = 1;
            _currentSliceStart = now;
            _currentState = ActivityState.Active;
            _currentAppId = null;
            _currentDomain = null;
            _pendingIntervals.Clear();
            _stagedScreenshotBytes = null;
            LastStopReason = null;

            _bridge.UpdateMonitoringContext("active", websiteScopeEnabled, sessionId, permittedHosts);
        }
    }

    public void SampleActivity(string? foregroundExe)
    {
        lock (_gate)
        {
            if (_activePeriodId is null) return;

            var now = _clock.UtcNow;
            if (now >= _authorizationExpiry)
            {
                // Authorization expired -> discard unsent monitoring data & stop immediately
                StopInternalLocked("authorization_expired", flushFinal: false);
                return;
            }

            var (isIdle, _) = _idleDetector.Sample();
            var nextState = isIdle ? ActivityState.Idle : ActivityState.Active;
            var (resolvedAppId, _) = nextState == ActivityState.Idle ? (null, "Idle") : _appResolver.Resolve(foregroundExe);
            var nextDomain = nextState == ActivityState.Idle ? null : _bridge.GetFreshVerifiedDomain(TimeSpan.FromSeconds(10));

            bool changed = nextState != _currentState || resolvedAppId != _currentAppId || nextDomain != _currentDomain;
            if (changed && _currentSliceStart is not null && now > _currentSliceStart.Value)
            {
                _pendingIntervals.Add(new ActivityIntervalInput(
                    Guid.NewGuid(),
                    _currentSliceStart.Value,
                    now,
                    _currentState,
                    _currentAppId,
                    _currentDomain));
                _currentSliceStart = now;
                _currentState = nextState;
                _currentAppId = resolvedAppId;
                _currentDomain = nextDomain;
            }
        }
    }

    public void StageScreenshotForDiscardWindow(byte[] webpBytes, string appIdentifier, int discardWindowSeconds = 5)
    {
        lock (_gate)
        {
            if (_activePeriodId is null) return;
            _stagedScreenshotBytes = webpBytes;
            _stagedScreenshotAppId = appIdentifier;
            _stagedScreenshotDiscardDeadline = _clock.UtcNow.AddSeconds(discardWindowSeconds);
        }
    }

    public void DiscardStagedScreenshot()
    {
        lock (_gate)
        {
            _stagedScreenshotBytes = null;
            _stagedScreenshotAppId = null;
            _stagedScreenshotDiscardDeadline = null;
        }
    }

    public (byte[] Bytes, string AppIdentifier, Guid PeriodId, Guid DeviceId)? TakeReadyStagedScreenshot()
    {
        lock (_gate)
        {
            if (_activePeriodId is null || _activeDeviceId is null || _stagedScreenshotBytes is null || _stagedScreenshotDiscardDeadline is null)
            {
                return null;
            }
            if (_clock.UtcNow < _stagedScreenshotDiscardDeadline.Value)
            {
                return null;
            }
            var res = (_stagedScreenshotBytes, _stagedScreenshotAppId!, _activePeriodId.Value, _activeDeviceId.Value);
            _stagedScreenshotBytes = null;
            _stagedScreenshotAppId = null;
            _stagedScreenshotDiscardDeadline = null;
            return res;
        }
    }

    /// <summary>
    /// Renews server authorization every 15 seconds and flushes activity batch.
    /// Failed renewal immediately stops monitoring and discards unsent monitoring buffers.
    /// </summary>
    public async Task TickRenewalAsync(CancellationToken ct = default)
    {
        Guid periodId;
        Guid deviceId;
        long seq;
        List<ActivityIntervalInput> batch;

        lock (_gate)
        {
            if (_activePeriodId is null || _activeDeviceId is null) return;
            var now = _clock.UtcNow;
            if (now >= _authorizationExpiry)
            {
                StopInternalLocked("authorization_expired", flushFinal: false);
                return;
            }
            if (now - _lastRenewalAttempt < TimeSpan.FromSeconds(15))
            {
                return;
            }

            if (_currentSliceStart is not null && now > _currentSliceStart.Value)
            {
                _pendingIntervals.Add(new ActivityIntervalInput(
                    Guid.NewGuid(),
                    _currentSliceStart.Value,
                    now,
                    _currentState,
                    _currentAppId,
                    _currentDomain));
                _currentSliceStart = now;
            }

            periodId = _activePeriodId.Value;
            deviceId = _activeDeviceId.Value;
            seq = ++_sequence;
            batch = _pendingIntervals.ToList();
            _lastRenewalAttempt = now;
        }

        bool renewed = await _transport.RenewAuthorizationAsync(periodId, deviceId, seq, ct);
        if (!renewed)
        {
            await StopImmediatelyAsync("renewal_failed", ct);
            return;
        }

        lock (_gate)
        {
            _authorizationExpiry = _clock.UtcNow.AddSeconds(30);
        }

        if (batch.Count > 0)
        {
            bool sent = await _transport.IngestActivityBatchAsync(periodId, deviceId, seq, batch, ct);
            if (sent)
            {
                lock (_gate)
                {
                    var sentIds = batch.Select(b => b.SourceEventId).ToHashSet();
                    _pendingIntervals.RemoveAll(p => sentIds.Contains(p.SourceEventId));
                }
            }
        }
    }

    public async Task StopImmediatelyAsync(string reason, CancellationToken ct = default)
    {
        Guid? periodId;
        Guid? deviceId;
        long seq;
        List<ActivityIntervalInput> finalBatch;

        lock (_gate)
        {
            if (_activePeriodId is null) return;
            periodId = _activePeriodId;
            deviceId = _activeDeviceId;
            seq = ++_sequence;

            bool isWithdrawalOrError = reason is "permission_withdrawn" or "renewal_failed" or "authorization_expired" or "device_revoked";
            if (!isWithdrawalOrError && _currentSliceStart is not null && _clock.UtcNow > _currentSliceStart.Value)
            {
                _pendingIntervals.Add(new ActivityIntervalInput(
                    Guid.NewGuid(),
                    _currentSliceStart.Value,
                    _clock.UtcNow,
                    _currentState,
                    _currentAppId,
                    _currentDomain));
            }

            finalBatch = isWithdrawalOrError ? [] : _pendingIntervals.ToList();
            StopInternalLocked(reason, flushFinal: !isWithdrawalOrError);
        }

        // Best-effort final flush & server stop; failure MUST NOT delay local stop
        if (periodId is not null && deviceId is not null)
        {
            try
            {
                if (finalBatch.Count > 0)
                {
                    await _transport.IngestActivityBatchAsync(periodId.Value, deviceId.Value, seq, finalBatch, ct);
                }
                await _transport.StopMonitoringAsync(periodId.Value, deviceId.Value, reason, ct);
            }
            catch
            {
                // Local stop already happened unconditionally
            }
        }
    }

    private void StopInternalLocked(string reason, bool flushFinal)
    {
        _activePeriodId = null;
        _activeSessionId = null;
        _activeDeviceId = null;
        _currentSliceStart = null;
        _currentAppId = null;
        _currentDomain = null;
        _stagedScreenshotBytes = null;
        _stagedScreenshotAppId = null;
        _stagedScreenshotDiscardDeadline = null;
        if (!flushFinal)
        {
            _pendingIntervals.Clear();
        }
        LastStopReason = reason;
        _idleDetector.Reset();
        _bridge.UpdateMonitoringContext("paused", false, null, []);
    }
}

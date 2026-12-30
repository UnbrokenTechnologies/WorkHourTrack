using System.Collections.ObjectModel;
using System.Text.Json;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using WorkHourTrack.Contracts;
using WorkHourTrack.Core.Capture;
using WorkHourTrack.Core.Clock;
using WorkHourTrack.Core.Ipc;
using WorkHourTrack.Core.Monitoring;
using WorkHourTrack.Core.Networking;
using WorkHourTrack.Core.Services;
using WorkHourTrack.Core.Storage;
using WorkHourTrack.Desktop.Services;

namespace WorkHourTrack.Desktop.ViewModels;

public sealed partial class MainViewModel : ObservableObject, IDisposable
{
    private readonly IClock _clock;
    private readonly SupabaseApiClient _api;
    private readonly SecureLocalStore _store;
    private readonly IdleDetector _idleDetector;
    private readonly ForegroundAppResolver _appResolver;
    private readonly NativeBridgeServer _bridge;
    private readonly MonitoringCoordinator _coordinator;
    private readonly WindowsGraphicsCaptureService _captureService;
    private readonly System.Timers.Timer _uiTimer;

    private OfflineSyncQueue? _syncQueue;
    private Guid? _deviceId;
    private Guid? _activeSessionId;
    private DateTimeOffset? _sessionCheckInAt;
    private DateTimeOffset? _breakStartedAt;
    private TimeSpan _accumulatedBreak = TimeSpan.Zero;
    private long _attendanceSequence = 1;
    private Guid? _activePolicyId;
    private string[] _permittedHosts = [];
    private HashSet<string> _allowCaptureIds = new(StringComparer.OrdinalIgnoreCase);
    private WindowCandidate? _selectedWindow;
    private int _screenshotIntervalMinutes = 10;
    private DateTimeOffset? _nextScreenshotAt;

    [ObservableProperty] private bool isLoggedIn;
    [ObservableProperty] private string email = "";
    [ObservableProperty] private string employeeDisplayName = "Not signed in";
    [ObservableProperty] private string statusBanner = "Sign in to start your shift.";
    [ObservableProperty] private string currentClockText = "00:00:00";
    [ObservableProperty] private string shiftLabel = "Standard Shift (09:00–18:00 IST)";
    [ObservableProperty] private string workedElapsedText = "00:00:00";
    [ObservableProperty] private string breakElapsedText = "00:00:00";
    [ObservableProperty] private string monitoringStateText = "Monitoring Off";
    [ObservableProperty] private string selectedSourceText = "None selected";
    [ObservableProperty] private string nextScreenshotText = "—";
    [ObservableProperty] private string syncStatusText = "Synced";
    [ObservableProperty] private bool isCheckedIn;
    [ObservableProperty] private bool isOnBreak;
    [ObservableProperty] private bool isMonitoringActive;
    [ObservableProperty] private bool canDiscardStagedScreenshot;

    public ObservableCollection<WindowCandidate> EligibleWindows { get; } = [];
    public event Action? MonitoringVisualStateChanged;

    public MainViewModel(
        IClock clock,
        SupabaseApiClient api,
        SecureLocalStore store,
        WindowsGraphicsCaptureService captureService)
    {
        _clock = clock;
        _api = api;
        _store = store;
        _captureService = captureService;

        _idleDetector = new IdleDetector(new Win32LastInputProvider(), _clock, 300);
        _appResolver = new ForegroundAppResolver();
        _bridge = new NativeBridgeServer(_clock);
        _bridge.Start();

        _coordinator = new MonitoringCoordinator(
            _clock,
            _idleDetector,
            _appResolver,
            _bridge,
            new SupabaseMonitoringTransport(_api));

        _uiTimer = new System.Timers.Timer(1000);
        _uiTimer.Elapsed += async (_, _) => await OnTickAsync();
        _uiTimer.Start();
    }

    public async Task<bool> SignInAsync(string userEmail, string password)
    {
        var (ok, session, err) = await _api.SignInWithPasswordAsync(userEmail.Trim().ToLowerInvariant(), password);
        if (!ok || session is null)
        {
            StatusBanner = $"Sign-in failed: {err}";
            return false;
        }

        _store.SaveUserJson(session.UserId, "auth_session", session);
        _syncQueue = new OfflineSyncQueue(_store, session.UserId);

        // Register or refresh device installation ID (never hardware fingerprint)
        var installId = _store.LoadUserJson<Guid>(session.UserId, "installation_id");
        if (installId == Guid.Empty)
        {
            installId = Guid.NewGuid();
            _store.SaveUserJson(session.UserId, "installation_id", installId);
        }

        var (devOk, devDoc, devErr) = await _api.CallRpcAsync("register_device", new
        {
            p_payload = new
            {
                request_id = Guid.NewGuid(),
                installation_id = installId,
                friendly_name = Environment.MachineName,
                app_version = "1.0.0",
            }
        });

        if (!devOk || devDoc is null)
        {
            StatusBanner = $"Device registration failed: {devErr}";
            return false;
        }

        _deviceId = devDoc.RootElement.GetProperty("device").GetProperty("id").GetGuid();
        Email = session.Email;
        IsLoggedIn = true;

        await ReconcileServerStateAsync();
        StatusBanner = "Signed in. Monitoring is OFF until you explicitly start it.";
        return true;
    }

    public async Task ReconcileServerStateAsync()
    {
        var today = DateTime.Now.ToString("yyyy-MM-dd");
        var (ok, doc, _) = await _api.CallRpcAsync("my_day_summary", new { p_date = today });
        if (!ok || doc is null) return;

        var root = doc.RootElement;
        if (root.TryGetProperty("employee", out var emp) && emp.ValueKind == JsonValueKind.Object)
        {
            EmployeeDisplayName = emp.GetProperty("display_name").GetString() ?? Email;
        }

        if (root.TryGetProperty("active_policy", out var pol) && pol.ValueKind == JsonValueKind.Object)
        {
            _activePolicyId = pol.GetProperty("id").GetGuid();
            _idleDetector.UpdateThreshold(pol.GetProperty("idle_threshold_seconds").GetInt32());
            _screenshotIntervalMinutes = pol.GetProperty("screenshot_interval_minutes").GetInt32();
        }

        if (root.TryGetProperty("open_session", out var sess) && sess.ValueKind == JsonValueKind.Object)
        {
            _activeSessionId = sess.GetProperty("id").GetGuid();
            _sessionCheckInAt = sess.GetProperty("check_in_at").GetDateTimeOffset();
            var status = sess.GetProperty("status").GetString();
            IsCheckedIn = status is "open" or "on_break";
            IsOnBreak = status == "on_break";
        }
        else
        {
            _activeSessionId = null;
            _sessionCheckInAt = null;
            IsCheckedIn = false;
            IsOnBreak = false;
        }

        // Flush any queued offline breaks/checkouts if online
        await FlushOfflineQueueAsync();
    }

    [RelayCommand]
    public async Task CheckInAsync()
    {
        if (_deviceId is null || IsCheckedIn) return;
        var req = new CheckInRequest(Guid.NewGuid(), _deviceId.Value, ++_attendanceSequence, _clock.UtcNow);
        var (ok, doc, err) = await _api.CallRpcAsync("check_in", new { p_payload = req });
        if (!ok || doc is null)
        {
            StatusBanner = $"Check-in blocked: {err}";
            return;
        }

        var sess = doc.RootElement.GetProperty("session");
        _activeSessionId = sess.GetProperty("id").GetGuid();
        _sessionCheckInAt = sess.GetProperty("check_in_at").GetDateTimeOffset();
        _accumulatedBreak = TimeSpan.Zero;
        IsCheckedIn = true;
        IsOnBreak = false;
        StatusBanner = "Checked in (attendance only). Press Start Monitoring if you wish to begin tracking.";
    }

    [RelayCommand]
    public async Task ToggleBreakAsync()
    {
        if (_deviceId is null || _activeSessionId is null) return;
        var eventId = Guid.NewGuid();
        var seq = ++_attendanceSequence;
        var now = _clock.UtcNow;

        if (!IsOnBreak)
        {
            await _coordinator.StopImmediatelyAsync("break_started");
            UpdateMonitoringUiState();

            var req = new BreakTransitionRequest(eventId, _activeSessionId.Value, _deviceId.Value, seq, now, BreakType.Unscheduled);
            var (ok, _, _) = await _api.CallRpcAsync("start_break", new { p_payload = req });
            if (!ok)
            {
                _syncQueue?.Enqueue(new QueuedAttendanceEvent(eventId, _activeSessionId.Value, AttendanceEventKind.StartBreak, seq, now, BreakType.Unscheduled));
            }
            _breakStartedAt = now;
            IsOnBreak = true;
            StatusBanner = "On unpaid break. Monitoring paused.";
        }
        else
        {
            var req = new BreakTransitionRequest(eventId, _activeSessionId.Value, _deviceId.Value, seq, now, BreakType.Unscheduled);
            var (ok, _, _) = await _api.CallRpcAsync("end_break", new { p_payload = req });
            if (!ok)
            {
                _syncQueue?.Enqueue(new QueuedAttendanceEvent(eventId, _activeSessionId.Value, AttendanceEventKind.EndBreak, seq, now, BreakType.Unscheduled));
            }
            if (_breakStartedAt is not null)
            {
                _accumulatedBreak += now - _breakStartedAt.Value;
                _breakStartedAt = null;
            }
            IsOnBreak = false;
            StatusBanner = "Break ended. Press Start Monitoring to resume observation if desired.";
        }
        UpdateSyncLabel();
    }

    [RelayCommand]
    public async Task CheckOutAsync()
    {
        if (_activeSessionId is null) return;
        await _coordinator.StopImmediatelyAsync("check_out");
        UpdateMonitoringUiState();

        var eventId = Guid.NewGuid();
        var seq = ++_attendanceSequence;
        var now = _clock.UtcNow;

        var req = new CheckOutRequest(eventId, _activeSessionId.Value, _deviceId, seq, now, SessionSource.Desktop);
        var (ok, _, _) = await _api.CallRpcAsync("check_out", new { p_payload = req });
        if (!ok)
        {
            _syncQueue?.Enqueue(new QueuedAttendanceEvent(eventId, _activeSessionId.Value, AttendanceEventKind.CheckOut, seq, now));
            StatusBanner = "Offline: Check-out saved in encrypted local queue (Pending sync).";
        }
        else
        {
            StatusBanner = "Checked out cleanly.";
        }

        _activeSessionId = null;
        _sessionCheckInAt = null;
        _breakStartedAt = null;
        IsCheckedIn = false;
        IsOnBreak = false;
        UpdateSyncLabel();
    }

    public async Task<bool> AcknowledgeAndStartMonitoringAsync(IReadOnlyList<MonitoringScope> scopes)
    {
        if (_deviceId is null || _activeSessionId is null || _activePolicyId is null || IsOnBreak)
        {
            StatusBanner = "Check in and ensure you are not on break before starting monitoring.";
            return false;
        }
        if (scopes.Count == 0) return false;

        var (ackOk, _, ackErr) = await _api.CallRpcAsync("acknowledge_policy", new
        {
            p_payload = new
            {
                request_id = Guid.NewGuid(),
                policy_id = _activePolicyId.Value,
                device_id = _deviceId.Value,
                enabled_scopes = scopes.Select(s => s switch
                {
                    MonitoringScope.Activity => "activity",
                    MonitoringScope.Website => "website",
                    MonitoringScope.Screenshot => "screenshot",
                    _ => "activity"
                }).ToArray()
            }
        });
        if (!ackOk)
        {
            StatusBanner = $"Policy acknowledgement failed: {ackErr}";
            return false;
        }

        var startReq = new StartMonitoringRequest(Guid.NewGuid(), _activeSessionId.Value, _deviceId.Value, _activePolicyId.Value, scopes);
        var (startOk, startDoc, startErr) = await _api.CallRpcAsync("start_monitoring", new { p_payload = startReq });
        if (!startOk || startDoc is null)
        {
            StatusBanner = $"Monitoring start declined: {startErr}";
            return false;
        }

        var period = startDoc.RootElement.GetProperty("period");
        var periodId = period.GetProperty("id").GetGuid();
        var expiry = period.GetProperty("authorization_expiry").GetDateTimeOffset();

        _coordinator.BeginAuthorizedPeriod(
            periodId,
            _activeSessionId.Value,
            _deviceId.Value,
            expiry,
            scopes.Contains(MonitoringScope.Website),
            _permittedHosts);

        if (scopes.Contains(MonitoringScope.Screenshot))
        {
            _nextScreenshotAt = _clock.UtcNow.AddMinutes(_screenshotIntervalMinutes);
        }

        UpdateMonitoringUiState();
        StatusBanner = "Monitoring active. Visible indicator and one-click Pause enabled.";
        return true;
    }

    [RelayCommand]
    public async Task PauseMonitoringAsync()
    {
        await _coordinator.StopImmediatelyAsync("employee_paused");
        _nextScreenshotAt = null;
        UpdateMonitoringUiState();
        StatusBanner = "Monitoring paused. Attendance timer continues separately.";
    }

    [RelayCommand]
    public void SkipNextScreenshot()
    {
        if (!IsMonitoringActive) return;
        _nextScreenshotAt = _clock.UtcNow.AddMinutes(_screenshotIntervalMinutes);
        StatusBanner = "Next screenshot skipped.";
    }

    [RelayCommand]
    public void DiscardPendingScreenshot()
    {
        _coordinator.DiscardStagedScreenshot();
        CanDiscardStagedScreenshot = false;
        StatusBanner = "Captured preview discarded locally before upload.";
    }

    public async Task HandlePowerOrLockStopAsync(string reason)
    {
        await _coordinator.StopImmediatelyAsync(reason);
        _nextScreenshotAt = null;
        UpdateMonitoringUiState();
    }

    private async Task FlushOfflineQueueAsync()
    {
        if (_syncQueue is null || _deviceId is null || _syncQueue.Count == 0) return;
        var batch = _syncQueue.Snapshot();
        var (ok, _, _) = await _api.CallRpcAsync("sync_attendance_events", new
        {
            p_payload = new
            {
                request_id = Guid.NewGuid(),
                device_id = _deviceId.Value,
                events = batch.Select(b => new
                {
                    event_id = b.EventId,
                    session_id = b.SessionId,
                    kind = b.Kind switch
                    {
                        AttendanceEventKind.StartBreak => "start_break",
                        AttendanceEventKind.EndBreak => "end_break",
                        AttendanceEventKind.CheckOut => "check_out",
                        _ => "check_out"
                    },
                    sequence = b.Sequence,
                    client_time = b.ClientTime,
                    break_type = b.BreakType?.ToString().ToLowerInvariant()
                })
            }
        });
        if (ok)
        {
            _syncQueue.MarkSynced(batch.Select(b => b.EventId));
        }
        UpdateSyncLabel();
    }

    private void UpdateSyncLabel()
    {
        int pending = _syncQueue?.Count ?? 0;
        SyncStatusText = pending > 0 ? $"Pending sync ({pending})" : "Synced";
    }

    private void UpdateMonitoringUiState()
    {
        IsMonitoringActive = _coordinator.IsMonitoringActive;
        MonitoringStateText = IsMonitoringActive ? "Monitoring Active" : "Monitoring Paused / Off";
        MonitoringVisualStateChanged?.Invoke();
    }

    private async Task OnTickAsync()
    {
        var now = _clock.UtcNow.ToOffset(TimeSpan.FromHours(5.5));
        CurrentClockText = now.ToString("HH:mm:ss");

        if (_sessionCheckInAt is not null)
        {
            var gross = _clock.UtcNow - _sessionCheckInAt.Value;
            var currentBreak = _accumulatedBreak + (_breakStartedAt is not null ? _clock.UtcNow - _breakStartedAt.Value : TimeSpan.Zero);
            var net = gross - currentBreak;
            WorkedElapsedText = (net < TimeSpan.Zero ? TimeSpan.Zero : net).ToString(@"hh\:mm\:ss");
            BreakElapsedText = currentBreak.ToString(@"hh\:mm\:ss");
        }
        else
        {
            WorkedElapsedText = "00:00:00";
            BreakElapsedText = "00:00:00";
        }

        if (_coordinator.IsMonitoringActive)
        {
            var fgProc = new Win32ForegroundProcessProvider().GetForegroundProcessName();
            _coordinator.SampleActivity(fgProc);
            await _coordinator.TickRenewalAsync();

            if (!_coordinator.IsMonitoringActive)
            {
                _nextScreenshotAt = null;
                UpdateMonitoringUiState();
                StatusBanner = $"Monitoring stopped ({_coordinator.LastStopReason}).";
            }

            if (_nextScreenshotAt is not null)
            {
                var remaining = _nextScreenshotAt.Value - _clock.UtcNow;
                NextScreenshotText = remaining > TimeSpan.Zero ? remaining.ToString(@"mm\:ss") : "Due now";
                if (remaining <= TimeSpan.Zero && _selectedWindow is not null && !_idleDetector.IsIdle)
                {
                    if (_captureService.IsSelectedWindowStillForegroundAndValid(_selectedWindow, _allowCaptureIds, out var currentState) && currentState is not null)
                    {
                        using var bmp = await _captureService.CaptureSingleFrameAsync(currentState.Handle);
                        if (bmp is not null)
                        {
                            var processed = WebpImageProcessor.ProcessInMemory(bmp, [], currentState.Width, currentState.Height);
                            if (processed.Success && processed.WebpBytes is not null)
                            {
                                _coordinator.StageScreenshotForDiscardWindow(processed.WebpBytes, currentState.ProcessExeName, 5);
                                CanDiscardStagedScreenshot = true;
                            }
                        }
                    }
                    _nextScreenshotAt = _clock.UtcNow.AddMinutes(_screenshotIntervalMinutes);
                }
            }

            var readyShot = _coordinator.TakeReadyStagedScreenshot();
            if (readyShot is not null)
            {
                CanDiscardStagedScreenshot = false;
                await _api.UploadScreenshotAsync(
                    readyShot.Value.PeriodId,
                    readyShot.Value.DeviceId,
                    _clock.UtcNow,
                    readyShot.Value.AppIdentifier,
                    readyShot.Value.Bytes);
            }
        }
        else
        {
            NextScreenshotText = "—";
        }

        if ((_syncQueue?.Count ?? 0) > 0)
        {
            await FlushOfflineQueueAsync();
        }
    }

    public void SelectWindowForCapture(WindowCandidate? window)
    {
        _selectedWindow = window;
        SelectedSourceText = window is null ? "None selected" : $"{window.ProcessExeName} ({window.Width}x{window.Height})";
    }

    public void Dispose()
    {
        _uiTimer.Stop();
        _uiTimer.Dispose();
        _bridge.Dispose();
    }
}

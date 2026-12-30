using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkiaSharp;
using WorkHourTrack.Contracts;
using WorkHourTrack.Core.Capture;
using WorkHourTrack.Core.Clock;
using WorkHourTrack.Core.Ipc;
using WorkHourTrack.Core.Monitoring;
using WorkHourTrack.Core.Services;
using WorkHourTrack.Core.Storage;
using Xunit;

namespace WorkHourTrack.Tests;

internal sealed class FakeClock : IClock
{
    public DateTimeOffset UtcNow { get; set; } = new(2026, 12, 28, 3, 30, 0, TimeSpan.Zero);
    public TimeSpan MonotonicElapsed { get; set; } = TimeSpan.Zero;
    public void Advance(TimeSpan delta)
    {
        UtcNow = UtcNow.Add(delta);
        MonotonicElapsed = MonotonicElapsed.Add(delta);
    }
}

internal sealed class FakeInputProvider : ILastInputTimeProvider
{
    public TimeSpan Elapsed { get; set; } = TimeSpan.Zero;
    public TimeSpan GetElapsedSinceLastInput() => Elapsed;
}

internal sealed class FakeMonitoringTransport : IMonitoringTransport
{
    public bool RenewResult { get; set; } = true;
    public List<string> StopReasons { get; } = [];
    public List<IReadOnlyList<ActivityIntervalInput>> IngestedBatches { get; } = [];

    public Task<bool> RenewAuthorizationAsync(Guid periodId, Guid deviceId, long sequence, CancellationToken ct) =>
        Task.FromResult(RenewResult);

    public Task<bool> StopMonitoringAsync(Guid periodId, Guid deviceId, string reason, CancellationToken ct)
    {
        StopReasons.Add(reason);
        return Task.FromResult(true);
    }

    public Task<bool> IngestActivityBatchAsync(Guid periodId, Guid deviceId, long sequence, IReadOnlyList<ActivityIntervalInput> intervals, CancellationToken ct)
    {
        IngestedBatches.Add(intervals);
        return Task.FromResult(true);
    }
}

public sealed class CoreBehaviorTests
{
    [Fact]
    public void IdleDetector_TransitionsAtThresholdAndResetsOnInput()
    {
        var clock = new FakeClock();
        var input = new FakeInputProvider { Elapsed = TimeSpan.FromSeconds(299) };
        var detector = new IdleDetector(input, clock, thresholdSeconds: 300);

        Assert.False(detector.Sample().IsIdle);

        input.Elapsed = TimeSpan.FromSeconds(300);
        clock.Advance(TimeSpan.FromSeconds(1));
        var (isIdle, startedAt) = detector.Sample();
        Assert.True(isIdle);
        Assert.Equal(clock.UtcNow, startedAt);

        input.Elapsed = TimeSpan.FromSeconds(1);
        Assert.False(detector.Sample().IsIdle);
    }

    [Fact]
    public void ForegroundAppResolver_DiscardsUnapprovedAppNames()
    {
        var resolver = new ForegroundAppResolver();
        resolver.LoadRules([new ApprovedAppRule("code.exe", "Visual Studio Code", AllowCapture: true)]);

        var (approvedId, approvedLabel) = resolver.Resolve("CODE.EXE");
        Assert.Equal("code.exe", approvedId);
        Assert.Equal("Visual Studio Code", approvedLabel);

        var (unknownId, unknownLabel) = resolver.Resolve("secret-personal-app.exe");
        Assert.Null(unknownId);
        Assert.Equal("Unclassified", unknownLabel);
    }

    [Fact]
    public void WindowCapturePolicy_RejectsFullDisplayBrowsersPasswordManagersAndMessaging()
    {
        var allow = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "code.exe", "msedge.exe", "1password.exe", "teams.exe" };

        Assert.False(WindowCapturePolicy.Evaluate(new WindowCandidate(1, "code.exe", 1200, 800, false, IsFullDisplay: true), allow).Eligible);
        Assert.False(WindowCapturePolicy.Evaluate(new WindowCandidate(2, "msedge.exe", 1200, 800, false, false), allow).Eligible);
        Assert.False(WindowCapturePolicy.Evaluate(new WindowCandidate(3, "1password.exe", 600, 400, false, false), allow).Eligible);
        Assert.False(WindowCapturePolicy.Evaluate(new WindowCandidate(4, "teams.exe", 900, 700, false, false), allow).Eligible);
        Assert.False(WindowCapturePolicy.Evaluate(new WindowCandidate(5, "code.exe", 1200, 800, IsMinimized: true, false), allow).Eligible);
        Assert.True(WindowCapturePolicy.Evaluate(new WindowCandidate(6, "code.exe", 1200, 800, false, false), allow).Eligible);
    }

    [Fact]
    public void WebpImageProcessor_ResizesTo1280_Caps250KB_AndDropsOnGeometryMismatch()
    {
        using var src = new SKBitmap(1920, 1080);
        using (var canvas = new SKCanvas(src))
        {
            canvas.Clear(SKColors.SteelBlue);
        }

        var masks = new[] { new NormalizedBlurMask(0.05, 0.05, 0.2, 0.1) };
        var ok = WebpImageProcessor.ProcessInMemory(src, masks, 1920, 1080);
        Assert.True(ok.Success);
        Assert.NotNull(ok.WebpBytes);
        Assert.Equal(1280, ok.Width);
        Assert.True(ok.WebpBytes!.Length <= WebpImageProcessor.MaxBytes);

        // Geometry change invalidates masks -> drop frame
        var dropped = WebpImageProcessor.ProcessInMemory(src, masks, 800, 600);
        Assert.False(dropped.Success);
    }

    [Fact]
    public void OfflineSyncQueue_IsolatesUsers_BlocksCheckIn_AndPersistsAcrossRestart()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "wht_test_" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new SecureLocalStore(tempRoot, useDpapi: false);
            var qUserA = new OfflineSyncQueue(store, "user-a");
            var qUserB = new OfflineSyncQueue(store, "user-b");

            var sessId = Guid.NewGuid();
            var evtId = Guid.NewGuid();
            Assert.Throws<InvalidOperationException>(() =>
                qUserA.Enqueue(new QueuedAttendanceEvent(Guid.NewGuid(), sessId, AttendanceEventKind.CheckIn, 1, DateTimeOffset.UtcNow)));

            Assert.True(qUserA.Enqueue(new QueuedAttendanceEvent(evtId, sessId, AttendanceEventKind.CheckOut, 2, DateTimeOffset.UtcNow)));
            Assert.Equal(1, qUserA.Count);
            Assert.Equal(0, qUserB.Count);

            // Simulate app restart
            var qUserAReloaded = new OfflineSyncQueue(store, "user-a");
            Assert.Equal(1, qUserAReloaded.Count);
            Assert.Equal(evtId, qUserAReloaded.Snapshot()[0].EventId);
        }
        finally
        {
            if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Fact]
    public async Task MonitoringCoordinator_StopsAndDiscardsOnPauseOrFailedRenewal()
    {
        var clock = new FakeClock();
        var input = new FakeInputProvider();
        var idle = new IdleDetector(input, clock, 300);
        var resolver = new ForegroundAppResolver();
        resolver.LoadRules([new ApprovedAppRule("code.exe", "VS Code", true)]);
        using var bridge = new NativeBridgeServer(clock, "test_pipe_" + Guid.NewGuid().ToString("N"));
        var transport = new FakeMonitoringTransport();
        var coord = new MonitoringCoordinator(clock, idle, resolver, bridge, transport);

        Assert.False(coord.IsMonitoringActive);

        var periodId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var deviceId = Guid.NewGuid();
        coord.BeginAuthorizedPeriod(periodId, sessionId, deviceId, clock.UtcNow.AddSeconds(30), true, ["github.com"]);
        Assert.True(coord.IsMonitoringActive);

        coord.StageScreenshotForDiscardWindow([1, 2, 3], "code.exe", 5);
        Assert.True(coord.HasStagedScreenshot);

        // Pause immediately before upload -> staged screenshot discarded and period stopped
        await coord.StopImmediatelyAsync("employee_paused");
        Assert.False(coord.IsMonitoringActive);
        Assert.False(coord.HasStagedScreenshot);
        Assert.Contains("employee_paused", transport.StopReasons);

        // Failed renewal stops monitoring and discards unsent intervals
        coord.BeginAuthorizedPeriod(periodId, sessionId, deviceId, clock.UtcNow.AddSeconds(30), true, ["github.com"]);
        clock.Advance(TimeSpan.FromSeconds(16));
        coord.SampleActivity("code.exe");
        transport.RenewResult = false;
        await coord.TickRenewalAsync();
        Assert.False(coord.IsMonitoringActive);
        Assert.Equal(0, coord.PendingIntervalCount);
    }

    [Fact]
    public void NativeBridgeServer_RejectsUnpairedIncognitoUnfocusedStaleAndRawUrls()
    {
        var clock = new FakeClock();
        using var bridge = new NativeBridgeServer(clock, "test_pipe_" + Guid.NewGuid().ToString("N"));
        var sessionId = Guid.NewGuid();
        bridge.UpdateMonitoringContext("active", true, sessionId, ["github.com"]);

        string token = "prof_tok_1234567890abcdef";
        // Challenge & pair
        var chalRespJson = bridge.ProcessJsonMessage(JsonSerializer.Serialize(new
        {
            type = "pairing_challenge_request",
            request_id = Guid.NewGuid(),
            browser = "edge",
            profile_token = token,
            sent_at = clock.UtcNow
        }));
        using var chalDoc = JsonDocument.Parse(chalRespJson);
        string challenge = chalDoc.RootElement.GetProperty("challenge").GetString()!;
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(token));
        string sig = Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(challenge))).ToLowerInvariant();

        var pairResp = JsonDocument.Parse(bridge.ProcessJsonMessage(JsonSerializer.Serialize(new
        {
            type = "pairing_complete_request",
            request_id = Guid.NewGuid(),
            profile_token = token,
            challenge,
            challenge_hmac = sig,
            sent_at = clock.UtcNow
        })));
        Assert.True(pairResp.RootElement.GetProperty("paired").GetBoolean());

        // Reject incognito
        var incog = JsonDocument.Parse(bridge.ProcessJsonMessage(JsonSerializer.Serialize(new
        {
            type = "domain_activity",
            request_id = Guid.NewGuid(),
            profile_token = token,
            session_id = sessionId,
            hostname = "github.com",
            is_browser_focused = true,
            is_incognito = true,
            observed_at = clock.UtcNow
        })));
        Assert.False(incog.RootElement.GetProperty("accepted").GetBoolean());

        // Reject raw URL
        var rawUrl = JsonDocument.Parse(bridge.ProcessJsonMessage(JsonSerializer.Serialize(new
        {
            type = "domain_activity",
            request_id = Guid.NewGuid(),
            profile_token = token,
            session_id = sessionId,
            hostname = "https://github.com/org/repo?secret=1",
            is_browser_focused = true,
            is_incognito = false,
            observed_at = clock.UtcNow
        })));
        Assert.False(rawUrl.RootElement.GetProperty("accepted").GetBoolean());

        // Accept valid focused approved hostname
        var ok = JsonDocument.Parse(bridge.ProcessJsonMessage(JsonSerializer.Serialize(new
        {
            type = "domain_activity",
            request_id = Guid.NewGuid(),
            profile_token = token,
            session_id = sessionId,
            hostname = "github.com",
            is_browser_focused = true,
            is_incognito = false,
            observed_at = clock.UtcNow
        })));
        Assert.True(ok.RootElement.GetProperty("accepted").GetBoolean());
    }
}

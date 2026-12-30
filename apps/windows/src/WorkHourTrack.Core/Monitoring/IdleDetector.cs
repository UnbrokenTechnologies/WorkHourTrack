using System.Runtime.InteropServices;
using WorkHourTrack.Core.Clock;

namespace WorkHourTrack.Core.Monitoring;

public interface ILastInputTimeProvider
{
    TimeSpan GetElapsedSinceLastInput();
}

public sealed class Win32LastInputProvider : ILastInputTimeProvider
{
    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO
    {
        public uint cbSize;
        public uint dwTime;
    }

    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    public TimeSpan GetElapsedSinceLastInput()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info))
        {
            return TimeSpan.Zero;
        }
        uint tickCount = unchecked((uint)Environment.TickCount);
        uint elapsedMs = unchecked(tickCount - info.dwTime);
        return TimeSpan.FromMilliseconds(elapsedMs);
    }
}

/// <summary>
/// Uses ONLY elapsed time since last OS input (GetLastInputInfo) to detect idle.
/// Never reads keystrokes, clicks, mouse coordinates, or clipboard.
/// Default threshold: 300 seconds (5 minutes).
/// </summary>
public sealed class IdleDetector
{
    private readonly ILastInputTimeProvider _inputProvider;
    private readonly IClock _clock;
    private TimeSpan _threshold;
    private bool _isIdle;
    private DateTimeOffset? _idleStartedAt;

    public IdleDetector(ILastInputTimeProvider inputProvider, IClock clock, int thresholdSeconds = 300)
    {
        _inputProvider = inputProvider;
        _clock = clock;
        _threshold = TimeSpan.FromSeconds(Math.Clamp(thresholdSeconds, 60, 3600));
    }

    public bool IsIdle => _isIdle;
    public DateTimeOffset? IdleStartedAt => _idleStartedAt;

    public void UpdateThreshold(int seconds)
    {
        _threshold = TimeSpan.FromSeconds(Math.Clamp(seconds, 60, 3600));
    }

    /// <summary>
    /// Evaluates current idle state. Returns (isIdle, idleTransitionStartedAtUtc).
    /// </summary>
    public (bool IsIdle, DateTimeOffset? IdleThresholdCrossedAt) Sample()
    {
        var elapsed = _inputProvider.GetElapsedSinceLastInput();
        var now = _clock.UtcNow;

        if (elapsed >= _threshold)
        {
            if (!_isIdle)
            {
                _isIdle = true;
                _idleStartedAt = now;
            }
            return (true, _idleStartedAt);
        }

        _isIdle = false;
        _idleStartedAt = null;
        return (false, null);
    }

    public void Reset()
    {
        _isIdle = false;
        _idleStartedAt = null;
    }
}

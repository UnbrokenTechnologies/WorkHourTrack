using System.Diagnostics;

namespace WorkHourTrack.Core.Clock;

public interface IClock
{
    DateTimeOffset UtcNow { get; }
    TimeSpan MonotonicElapsed { get; }
}

public sealed class SystemClock : IClock
{
    private readonly Stopwatch _stopwatch = Stopwatch.StartNew();

    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;
    public TimeSpan MonotonicElapsed => _stopwatch.Elapsed;
}

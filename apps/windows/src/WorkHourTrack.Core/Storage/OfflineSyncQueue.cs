using WorkHourTrack.Contracts;

namespace WorkHourTrack.Core.Storage;

public sealed record QueuedAttendanceEvent(
    Guid EventId,
    Guid SessionId,
    AttendanceEventKind Kind,
    long Sequence,
    DateTimeOffset ClientTime,
    BreakType? BreakType = null
);

/// <summary>
/// Bounded, encrypted, per-user offline sync queue for breaks, resumes, and check-outs.
/// Never queues check_in, screenshots, or monitoring activity offline.
/// </summary>
public sealed class OfflineSyncQueue
{
    public const int MaxQueueSize = 500;
    private const string QueueFileName = "attendance_queue";

    private readonly SecureLocalStore _store;
    private readonly string _userScopeKey;
    private readonly List<QueuedAttendanceEvent> _items;
    private readonly object _gate = new();

    public OfflineSyncQueue(SecureLocalStore store, string userScopeKey)
    {
        _store = store;
        _userScopeKey = userScopeKey;
        _items = _store.LoadUserJson<List<QueuedAttendanceEvent>>(_userScopeKey, QueueFileName) ?? [];
    }

    public int Count
    {
        get { lock (_gate) return _items.Count; }
    }

    public IReadOnlyList<QueuedAttendanceEvent> Snapshot()
    {
        lock (_gate) return _items.ToList();
    }

    public bool Enqueue(QueuedAttendanceEvent item)
    {
        if (item.Kind == AttendanceEventKind.CheckIn)
        {
            throw new InvalidOperationException("Check-in requires online authorization and cannot be queued offline.");
        }

        lock (_gate)
        {
            if (_items.Any(x => x.EventId == item.EventId))
            {
                return true;
            }
            if (_items.Count >= MaxQueueSize)
            {
                return false;
            }
            _items.Add(item);
            _items.Sort((a, b) => a.Sequence.CompareTo(b.Sequence));
            _store.SaveUserJson(_userScopeKey, QueueFileName, _items);
            return true;
        }
    }

    public void MarkSynced(IEnumerable<Guid> eventIds)
    {
        var set = eventIds.ToHashSet();
        lock (_gate)
        {
            _items.RemoveAll(x => set.Contains(x.EventId));
            _store.SaveUserJson(_userScopeKey, QueueFileName, _items);
        }
    }
}

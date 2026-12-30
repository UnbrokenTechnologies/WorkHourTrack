using System.Diagnostics;
using System.Runtime.InteropServices;

namespace WorkHourTrack.Core.Monitoring;

public sealed record ApprovedAppRule(
    string NormalizedIdentifier,
    string SafeLabel,
    bool AllowCapture
);

public interface IForegroundProcessProvider
{
    string? GetForegroundProcessName();
}

public sealed class Win32ForegroundProcessProvider : IForegroundProcessProvider
{
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    public string? GetForegroundProcessName()
    {
        var hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return null;

        _ = GetWindowThreadProcessId(hwnd, out uint pid);
        if (pid == 0) return null;

        try
        {
            using var proc = Process.GetProcessById((int)pid);
            // Only extract executable base name (never window title, never full file path)
            return $"{proc.ProcessName.ToLowerInvariant()}.exe";
        }
        catch
        {
            return null;
        }
    }
}

/// <summary>
/// Resolves foreground application locally against approved identifiers.
/// Unapproved apps are immediately reduced to null (Unclassified) without retaining name, path, or title.
/// </summary>
public sealed class ForegroundAppResolver
{
    private readonly Dictionary<string, ApprovedAppRule> _approvedByIdentifier = new(StringComparer.OrdinalIgnoreCase);

    public void LoadRules(IEnumerable<ApprovedAppRule> rules)
    {
        _approvedByIdentifier.Clear();
        foreach (var r in rules)
        {
            _approvedByIdentifier[r.NormalizedIdentifier.Trim().ToLowerInvariant()] = r;
        }
    }

    public (string? ApprovedIdentifier, string SafeLabel) Resolve(string? processExeName)
    {
        if (string.IsNullOrWhiteSpace(processExeName))
        {
            return (null, "Unclassified");
        }

        var normalized = processExeName.Trim().ToLowerInvariant();
        if (_approvedByIdentifier.TryGetValue(normalized, out var rule))
        {
            return (rule.NormalizedIdentifier, rule.SafeLabel);
        }

        // Discard unapproved app identity immediately
        return (null, "Unclassified");
    }
}

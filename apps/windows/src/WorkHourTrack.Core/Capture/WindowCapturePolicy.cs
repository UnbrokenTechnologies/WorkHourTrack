namespace WorkHourTrack.Core.Capture;

public sealed record WindowCandidate(
    IntPtr Handle,
    string ProcessExeName,
    int Width,
    int Height,
    bool IsMinimized,
    bool IsFullDisplay
);

/// <summary>
/// Fail-closed eligibility policy for single-window screenshot capture.
/// Rejects full displays, browsers, password managers, private messaging, security prompts, and unverified sources.
/// </summary>
public static class WindowCapturePolicy
{
    private static readonly HashSet<string> BlockedProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        // Browsers
        "msedge.exe", "chrome.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "iexplore.exe",
        // Password managers
        "1password.exe", "bitwarden.exe", "keepass.exe", "keepassxc.exe", "dashlane.exe", "lastpass.exe",
        // Private messaging
        "whatsapp.exe", "telegram.exe", "signal.exe", "discord.exe", "slack.exe", "ms-teams.exe", "teams.exe",
        // OS security prompts / credential UI
        "consent.exe", "credentialuibroker.exe", "lockapp.exe", "logonui.exe"
    };

    public static (bool Eligible, string Reason) Evaluate(
        WindowCandidate? candidate,
        IReadOnlySet<string> allowCaptureIdentifiers)
    {
        if (candidate is null || candidate.Handle == IntPtr.Zero)
        {
            return (false, "No verified window handle was selected.");
        }

        if (candidate.IsFullDisplay)
        {
            return (false, "Full-display capture is prohibited. Select a single eligible application window.");
        }

        if (candidate.IsMinimized || candidate.Width <= 0 || candidate.Height <= 0)
        {
            return (false, "Selected window is minimized or has zero geometry.");
        }

        var exe = candidate.ProcessExeName.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(exe) || BlockedProcesses.Contains(exe))
        {
            return (false, $"Application '{exe}' is blocked from screenshot capture for privacy.");
        }

        if (!allowCaptureIdentifiers.Contains(exe))
        {
            return (false, $"Application '{exe}' is not marked allow_capture in the active policy.");
        }

        return (true, "Eligible");
    }
}

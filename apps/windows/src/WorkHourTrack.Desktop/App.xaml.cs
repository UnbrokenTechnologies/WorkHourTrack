using System.Drawing;
using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Win32;
using WorkHourTrack.Core.Clock;
using WorkHourTrack.Core.Networking;
using WorkHourTrack.Core.Storage;
using WorkHourTrack.Desktop.Services;
using WorkHourTrack.Desktop.ViewModels;
using WorkHourTrack.Desktop.Views;
using WinForms = System.Windows.Forms;

namespace WorkHourTrack.Desktop;

public partial class App : System.Windows.Application
{
    private MainViewModel? _vm;
    private WinForms.NotifyIcon? _trayIcon;
    private Icon? _activeIcon;
    private Icon? _idleIcon;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        var configPath = Path.Combine(AppContext.BaseDirectory, "appsettings.json");
        string supabaseUrl = "http://127.0.0.1:54321";
        string publishableKey = "sb_publishable_replace_with_local_or_hosted_key";

        if (File.Exists(configPath))
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(configPath));
            supabaseUrl = doc.RootElement.GetProperty("SupabaseUrl").GetString() ?? supabaseUrl;
            publishableKey = doc.RootElement.GetProperty("SupabasePublishableKey").GetString() ?? publishableKey;
        }

        var clock = new SystemClock();
        var api = new SupabaseApiClient(supabaseUrl, publishableKey);
        var store = new SecureLocalStore();
        var capture = new WindowsGraphicsCaptureService();

        _vm = new MainViewModel(clock, api, store, capture);

        InitializeTrayIcon();
        SystemEvents.SessionSwitch += OnSessionSwitch;
        SystemEvents.PowerModeChanged += OnPowerModeChanged;

        var window = new MainWindow(_vm, capture);
        MainWindow = window;
        window.Show();
    }

    private void InitializeTrayIcon()
    {
        _activeIcon = CreateStatusIcon(Color.FromArgb(13, 148, 136)); // Teal when monitoring active
        _idleIcon = CreateStatusIcon(Color.FromArgb(71, 85, 105));   // Slate when paused/off

        _trayIcon = new WinForms.NotifyIcon
        {
            Icon = _idleIcon,
            Text = "WorkHourTrack — Monitoring Off",
            Visible = true,
        };

        var menu = new WinForms.ContextMenuStrip();
        menu.Items.Add("Open Mini Window", null, (_, _) => ShowMainWindow());
        menu.Items.Add("Pause Monitoring", null, async (_, _) =>
        {
            if (_vm is not null) await _vm.PauseMonitoringAsync();
        });
        menu.Items.Add("Exit", null, (_, _) => Shutdown());
        _trayIcon.ContextMenuStrip = menu;
        _trayIcon.DoubleClick += (_, _) => ShowMainWindow();

        if (_vm is not null)
        {
            _vm.MonitoringVisualStateChanged += () =>
            {
                Dispatcher.Invoke(() =>
                {
                    if (_trayIcon is null || _vm is null) return;
                    _trayIcon.Icon = _vm.IsMonitoringActive ? _activeIcon : _idleIcon;
                    _trayIcon.Text = _vm.IsMonitoringActive
                        ? "WorkHourTrack — Monitoring Active"
                        : "WorkHourTrack — Monitoring Paused / Off";
                });
            };
        }
    }

    private void ShowMainWindow()
    {
        if (MainWindow is null) return;
        MainWindow.Show();
        MainWindow.WindowState = WindowState.Normal;
        MainWindow.Activate();
    }

    private async void OnSessionSwitch(object sender, SessionSwitchEventArgs e)
    {
        if (_vm is null) return;
        if (e.Reason is SessionSwitchReason.SessionLock or SessionSwitchReason.SessionLogoff or SessionSwitchReason.ConsoleDisconnect)
        {
            await _vm.HandlePowerOrLockStopAsync($"os_{e.Reason}");
        }
    }

    private async void OnPowerModeChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (_vm is null) return;
        if (e.Mode == PowerModes.Suspend)
        {
            await _vm.HandlePowerOrLockStopAsync("os_sleep");
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        SystemEvents.PowerModeChanged -= OnPowerModeChanged;
        if (_vm is not null)
        {
            _vm.HandlePowerOrLockStopAsync("app_exit").GetAwaiter().GetResult();
            _vm.Dispose();
        }
        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }
        _activeIcon?.Dispose();
        _idleIcon?.Dispose();
        base.OnExit(e);
    }

    private static Icon CreateStatusIcon(Color color)
    {
        using var bmp = new Bitmap(16, 16);
        using var g = Graphics.FromImage(bmp);
        g.Clear(Color.Transparent);
        using var brush = new SolidBrush(color);
        g.FillEllipse(brush, 1, 1, 14, 14);
        return Icon.FromHandle(bmp.GetHicon());
    }
}

using System.ComponentModel;
using System.Globalization;
using System.Windows;
using System.Windows.Data;
using WorkHourTrack.Contracts;
using WorkHourTrack.Desktop.Services;
using WorkHourTrack.Desktop.ViewModels;

namespace WorkHourTrack.Desktop.Views;

public partial class MainWindow : Window
{
    private readonly MainViewModel _vm;
    private readonly WindowsGraphicsCaptureService _captureService;

    public MainWindow(MainViewModel vm, WindowsGraphicsCaptureService captureService)
    {
        Resources["BoolToVisInverted"] = new InverseBoolToVisibilityConverter();
        Resources["InvertBool"] = new InverseBoolConverter();
        InitializeComponent();
        _vm = vm;
        _captureService = captureService;
        DataContext = vm;
    }

    private async void SignIn_Click(object sender, RoutedEventArgs e)
    {
        await _vm.SignInAsync(EmailInput.Text, PasswordInput.Password);
    }

    private async void StartMonitoring_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new PolicyConsentDialog { Owner = this };
        if (dialog.ShowDialog() == true)
        {
            await _vm.AcknowledgeAndStartMonitoringAsync(dialog.SelectedScopes);
        }
    }

    private void SelectWindow_Click(object sender, RoutedEventArgs e)
    {
        var windows = _captureService.ListEligibleWindows(new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "code.exe" });
        if (windows.Count == 0)
        {
            System.Windows.MessageBox.Show(
                "No eligible approved work application windows are currently open (browsers, password managers, and messaging apps are excluded).",
                "Window Selection",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
            return;
        }
        _vm.SelectWindowForCapture(windows[0]);
    }

    private async void MainWindow_OnClosing(object? sender, CancelEventArgs e)
    {
        await _vm.HandlePowerOrLockStopAsync("window_closed");
        if (_vm.IsCheckedIn)
        {
            System.Windows.MessageBox.Show(
                "Observation has been stopped immediately. Note: your attendance work session is still open — check out from the app or web portal when your shift ends.",
                "WorkHourTrack",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
    }
}

public sealed class InverseBoolToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is true ? Visibility.Collapsed : Visibility.Visible;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

public sealed class InverseBoolConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is bool b ? !b : true;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

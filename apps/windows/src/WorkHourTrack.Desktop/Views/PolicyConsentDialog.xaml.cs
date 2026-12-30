using System.Windows;
using WorkHourTrack.Contracts;

namespace WorkHourTrack.Desktop.Views;

public partial class PolicyConsentDialog : Window
{
    public List<MonitoringScope> SelectedScopes { get; } = [];

    public PolicyConsentDialog()
    {
        InitializeComponent();
    }

    private void Confirm_Click(object sender, RoutedEventArgs e)
    {
        SelectedScopes.Clear();
        if (ActivityCheck.IsChecked == true) SelectedScopes.Add(MonitoringScope.Activity);
        if (WebsiteCheck.IsChecked == true) SelectedScopes.Add(MonitoringScope.Website);
        if (ScreenshotCheck.IsChecked == true) SelectedScopes.Add(MonitoringScope.Screenshot);

        if (SelectedScopes.Count == 0)
        {
            System.Windows.MessageBox.Show("Select at least one optional monitoring scope, or Cancel to continue with attendance only.", "Consent Required");
            return;
        }
        DialogResult = true;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
    }
}

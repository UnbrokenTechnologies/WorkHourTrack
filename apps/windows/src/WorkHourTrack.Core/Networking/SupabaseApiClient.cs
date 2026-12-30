using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace WorkHourTrack.Core.Networking;

public sealed class SupabaseAuthSession
{
    public string AccessToken { get; set; } = "";
    public string RefreshToken { get; set; } = "";
    public string UserId { get; set; } = "";
    public string Email { get; set; } = "";
    public DateTimeOffset ExpiresAt { get; set; }
}

public sealed class SupabaseApiClient
{
    private readonly HttpClient _http;
    private readonly string _baseUrl;
    private readonly string _publishableKey;
    private SupabaseAuthSession? _session;

    public SupabaseApiClient(string baseUrl, string publishableKey, HttpClient? httpClient = null)
    {
        _baseUrl = baseUrl.TrimEnd('/');
        _publishableKey = publishableKey;
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
    }

    public SupabaseAuthSession? Session => _session;

    public void SetSession(SupabaseAuthSession? session) => _session = session;

    public async Task<(bool Ok, SupabaseAuthSession? Session, string? Error)> SignInWithPasswordAsync(
        string email, string password, CancellationToken ct = default)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/auth/v1/token?grant_type=password");
        req.Headers.Add("apikey", _publishableKey);
        req.Content = new StringContent(JsonSerializer.Serialize(new { email, password }), Encoding.UTF8, "application/json");

        using var res = await _http.SendAsync(req, ct);
        var json = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
        {
            return (false, null, json);
        }

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var session = new SupabaseAuthSession
        {
            AccessToken = root.GetProperty("access_token").GetString() ?? "",
            RefreshToken = root.GetProperty("refresh_token").GetString() ?? "",
            UserId = root.GetProperty("user").GetProperty("id").GetString() ?? "",
            Email = root.GetProperty("user").GetProperty("email").GetString() ?? email,
            ExpiresAt = DateTimeOffset.UtcNow.AddSeconds(root.GetProperty("expires_in").GetInt32()),
        };
        _session = session;
        return (true, session, null);
    }

    public async Task<bool> RefreshSessionIfNeededAsync(CancellationToken ct = default)
    {
        if (_session is null) return false;
        if (_session.ExpiresAt > DateTimeOffset.UtcNow.AddMinutes(2)) return true;

        var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/auth/v1/token?grant_type=refresh_token");
        req.Headers.Add("apikey", _publishableKey);
        req.Content = new StringContent(JsonSerializer.Serialize(new { refresh_token = _session.RefreshToken }), Encoding.UTF8, "application/json");

        using var res = await _http.SendAsync(req, ct);
        if (!res.IsSuccessStatusCode) return false;

        var json = await res.Content.ReadAsStringAsync(ct);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        _session = new SupabaseAuthSession
        {
            AccessToken = root.GetProperty("access_token").GetString() ?? "",
            RefreshToken = root.GetProperty("refresh_token").GetString() ?? "",
            UserId = _session.UserId,
            Email = _session.Email,
            ExpiresAt = DateTimeOffset.UtcNow.AddSeconds(root.GetProperty("expires_in").GetInt32()),
        };
        return true;
    }

    public async Task<(bool Ok, JsonDocument? Doc, string? Error)> CallRpcAsync(
        string functionName, object payload, CancellationToken ct = default)
    {
        if (_session is null) return (false, null, "UNAUTHENTICATED");
        await RefreshSessionIfNeededAsync(ct);

        var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/rest/v1/rpc/{functionName}");
        req.Headers.Add("apikey", _publishableKey);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _session.AccessToken);
        req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");

        using var res = await _http.SendAsync(req, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
        {
            return (false, null, body);
        }

        return (true, string.IsNullOrWhiteSpace(body) ? null : JsonDocument.Parse(body), null);
    }

    public async Task<(bool Ok, string? Error)> UploadScreenshotAsync(
        Guid periodId, Guid deviceId, DateTimeOffset capturedAt, string appIdentifier, byte[] webpBytes, CancellationToken ct = default)
    {
        if (_session is null) return (false, "UNAUTHENTICATED");
        await RefreshSessionIfNeededAsync(ct);

        using var form = new MultipartFormDataContent();
        var metaJson = JsonSerializer.Serialize(new
        {
            request_id = Guid.NewGuid(),
            period_id = periodId,
            device_id = deviceId,
            captured_at = capturedAt,
            app_identifier = appIdentifier,
        });
        form.Add(new StringContent(metaJson, Encoding.UTF8, "application/json"), "metadata");
        var fileContent = new ByteArrayContent(webpBytes);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("image/webp");
        form.Add(fileContent, "file", "capture.webp");

        var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/functions/v1/upload-screenshot");
        req.Headers.Add("apikey", _publishableKey);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _session.AccessToken);
        req.Content = form;

        using var res = await _http.SendAsync(req, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        return res.IsSuccessStatusCode ? (true, null) : (false, body);
    }
}

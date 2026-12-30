using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace WorkHourTrack.Core.Storage;

/// <summary>
/// Windows DPAPI (ProtectedData CurrentUser) isolated per-user encrypted storage.
/// Keeps one employee's session tokens and offline sync queue strictly separate from another's.
/// </summary>
public sealed class SecureLocalStore
{
    private readonly string _rootDirectory;
    private readonly bool _useDpapi;

    public SecureLocalStore(string? rootDirectory = null, bool useDpapi = true)
    {
        _rootDirectory = rootDirectory
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WorkHourTrack");
        _useDpapi = useDpapi;
        Directory.CreateDirectory(_rootDirectory);
    }

    public void SaveUserJson<T>(string userScopeKey, string fileName, T data)
    {
        var dir = GetUserDirectory(userScopeKey);
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, $"{fileName}.dat");
        var jsonBytes = JsonSerializer.SerializeToUtf8Bytes(data);
        var entropy = Encoding.UTF8.GetBytes($"WorkHourTrack::{userScopeKey}");
        var protectedBytes = _useDpapi
            ? ProtectedData.Protect(jsonBytes, entropy, DataProtectionScope.CurrentUser)
            : jsonBytes;

        var tempPath = path + ".tmp";
        File.WriteAllBytes(tempPath, protectedBytes);
        File.Move(tempPath, path, overwrite: true);
    }

    public T? LoadUserJson<T>(string userScopeKey, string fileName)
    {
        var path = Path.Combine(GetUserDirectory(userScopeKey), $"{fileName}.dat");
        if (!File.Exists(path)) return default;

        try
        {
            var protectedBytes = File.ReadAllBytes(path);
            var entropy = Encoding.UTF8.GetBytes($"WorkHourTrack::{userScopeKey}");
            var plainBytes = _useDpapi
                ? ProtectedData.Unprotect(protectedBytes, entropy, DataProtectionScope.CurrentUser)
                : protectedBytes;
            return JsonSerializer.Deserialize<T>(plainBytes);
        }
        catch
        {
            return default;
        }
    }

    public void DeleteUserFile(string userScopeKey, string fileName)
    {
        var path = Path.Combine(GetUserDirectory(userScopeKey), $"{fileName}.dat");
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }

    private string GetUserDirectory(string userScopeKey)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(userScopeKey)))[..16];
        return Path.Combine(_rootDirectory, "users", hash);
    }
}

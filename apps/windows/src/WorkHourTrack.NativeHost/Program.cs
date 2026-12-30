using System.Buffers.Binary;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace WorkHourTrack.NativeHost;

/// <summary>
/// Small Chrome/Edge Native Messaging host bridge.
/// Relays strict JSON messages over stdin/stdout to the running WorkHourTrack.Desktop Named Pipe.
/// Never starts monitoring on its own and holds zero Supabase credentials or tokens.
/// </summary>
internal static class Program
{
    private const int MaxNativeMessageBytes = 64 * 1024;

    public static async Task<int> Main()
    {
        var sid = WindowsIdentity.GetCurrent().User?.Value ?? "default";
        var pipeName = $"WorkHourTrackBridge_{sid}";

        using var stdin = Console.OpenStandardInput();
        using var stdout = Console.OpenStandardOutput();

        var lenBuf = new byte[4];
        while (true)
        {
            int readLen = await ReadExactAsync(stdin, lenBuf, 4);
            if (readLen == 0) break; // Browser closed stdin cleanly
            if (readLen < 4) break;

            int msgLen = BinaryPrimitives.ReadInt32LittleEndian(lenBuf);
            if (msgLen <= 0 || msgLen > MaxNativeMessageBytes)
            {
                await WriteNativeMessageAsync(stdout, JsonSerializer.Serialize(new { ok = false, error = "invalid_message_length" }));
                break;
            }

            var payloadBuf = new byte[msgLen];
            if (await ReadExactAsync(stdin, payloadBuf, msgLen) < msgLen) break;

            var json = Encoding.UTF8.GetString(payloadBuf);
            var reply = await ForwardToDesktopPipeAsync(pipeName, json);
            await WriteNativeMessageAsync(stdout, reply);
        }

        return 0;
    }

    private static async Task<string> ForwardToDesktopPipeAsync(string pipeName, string json)
    {
        try
        {
            await using var client = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(1500));
            await client.ConnectAsync(cts.Token);

            await using var writer = new StreamWriter(client, Encoding.UTF8, leaveOpen: true) { AutoFlush = true };
            using var reader = new StreamReader(client, Encoding.UTF8, leaveOpen: true);

            await writer.WriteLineAsync(json.Replace('\r', ' ').Replace('\n', ' '));
            var line = await reader.ReadLineAsync(cts.Token);
            return string.IsNullOrWhiteSpace(line)
                ? JsonSerializer.Serialize(new { ok = false, monitoring_state = "unavailable", error = "empty_desktop_reply" })
                : line;
        }
        catch
        {
            return JsonSerializer.Serialize(new
            {
                type = "status_update",
                ok = false,
                paired = false,
                monitoring_state = "unavailable",
                website_scope_enabled = false,
                permitted_hosts = Array.Empty<string>(),
                error = "desktop_app_not_running"
            });
        }
    }

    private static async Task<int> ReadExactAsync(Stream stream, byte[] buffer, int count)
    {
        int offset = 0;
        while (offset < count)
        {
            int n = await stream.ReadAsync(buffer.AsMemory(offset, count - offset));
            if (n == 0) return offset;
            offset += n;
        }
        return offset;
    }

    private static async Task WriteNativeMessageAsync(Stream stdout, string json)
    {
        var bytes = Encoding.UTF8.GetBytes(json);
        var lenBuf = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(lenBuf, bytes.Length);
        await stdout.WriteAsync(lenBuf);
        await stdout.WriteAsync(bytes);
        await stdout.FlushAsync();
    }
}

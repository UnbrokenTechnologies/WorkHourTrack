using SkiaSharp;

namespace WorkHourTrack.Core.Capture;

public sealed record NormalizedBlurMask(
    double XRatio,
    double YRatio,
    double WidthRatio,
    double HeightRatio
);

/// <summary>
/// In-memory WebP processor using SkiaSharp.
/// Applies employee-defined masks + subtle default blur, resizes to max 1280px width,
/// strips all metadata (fresh SKBitmap encode), and caps output at 250 KB (256,000 bytes).
/// </summary>
public static class WebpImageProcessor
{
    public const int MaxWidth = 1280;
    public const int MaxBytes = 256_000;

    public static (bool Success, byte[]? WebpBytes, int Width, int Height, string? FailureReason) ProcessInMemory(
        SKBitmap rawSource,
        IReadOnlyList<NormalizedBlurMask> employeeMasks,
        int expectedSourceWidth,
        int expectedSourceHeight,
        bool applyDefaultLightBlur = true)
    {
        if (rawSource.Width <= 0 || rawSource.Height <= 0)
        {
            return (false, null, 0, 0, "Invalid source frame dimensions.");
        }

        // Drop frame if window geometry changed significantly and invalidated masks
        if (employeeMasks.Count > 0 &&
            (Math.Abs(rawSource.Width - expectedSourceWidth) > 32 || Math.Abs(rawSource.Height - expectedSourceHeight) > 32))
        {
            return (false, null, 0, 0, "Window geometry changed; employee blur masks invalidated.");
        }

        int targetWidth = Math.Min(MaxWidth, rawSource.Width);
        int targetHeight = Math.Max(1, (int)Math.Round(rawSource.Height * (targetWidth / (double)rawSource.Width)));

        using var targetBitmap = new SKBitmap(targetWidth, targetHeight, SKColorType.Rgba8888, SKAlphaType.Opaque);
        using (var canvas = new SKCanvas(targetBitmap))
        {
            canvas.Clear(SKColors.White);

            using var basePaint = new SKPaint
            {
                IsAntialias = true,
                ImageFilter = applyDefaultLightBlur ? SKImageFilter.CreateBlur(1.2f, 1.2f) : null,
            };
            canvas.DrawBitmap(rawSource, new SKRect(0, 0, targetWidth, targetHeight), basePaint);

            // Apply employee-defined privacy masks (solid opaque + heavy blur mask)
            foreach (var mask in employeeMasks)
            {
                if (mask.WidthRatio <= 0 || mask.HeightRatio <= 0 ||
                    mask.XRatio < 0 || mask.YRatio < 0 ||
                    mask.XRatio + mask.WidthRatio > 1.01 || mask.YRatio + mask.HeightRatio > 1.01)
                {
                    return (false, null, 0, 0, "Mask rectangle out of bounds.");
                }

                var rect = new SKRect(
                    (float)(mask.XRatio * targetWidth),
                    (float)(mask.YRatio * targetHeight),
                    (float)((mask.XRatio + mask.WidthRatio) * targetWidth),
                    (float)((mask.YRatio + mask.HeightRatio) * targetHeight));

                using var maskPaint = new SKPaint { Color = new SKColor(30, 41, 59), Style = SKPaintStyle.Fill };
                canvas.DrawRect(rect, maskPaint);
            }
        }

        using var image = SKImage.FromBitmap(targetBitmap);
        foreach (int quality in new[] { 78, 65, 50, 35, 22 })
        {
            using var data = image.Encode(SKEncodedImageFormat.Webp, quality);
            if (data is not null && data.Size <= MaxBytes)
            {
                return (true, data.ToArray(), targetWidth, targetHeight, null);
            }
        }

        return (false, null, targetWidth, targetHeight, "Encoded WebP exceeded 250 KB cap even at lowest quality.");
    }
}

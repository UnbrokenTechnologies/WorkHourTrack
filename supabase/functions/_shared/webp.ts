export interface WebpValidationResult {
  valid: boolean;
  width: number;
  height: number;
  reason?: string;
}

/**
 * Validates RIFF/WEBP container signature and extracts true VP8/VP8L/VP8X dimensions
 * from the binary stream without trusting client-supplied dimensions.
 */
export function validateWebpBinary(bytes: Uint8Array, maxBytes = 256000, maxWidth = 1280): WebpValidationResult {
  if (bytes.byteLength < 30) {
    return { valid: false, width: 0, height: 0, reason: 'Payload too small to be a valid WebP image.' };
  }
  if (bytes.byteLength > maxBytes) {
    return { valid: false, width: 0, height: 0, reason: 'Image exceeds 250 KB limit.' };
  }

  // RIFF....WEBP
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || webp !== 'WEBP') {
    return { valid: false, width: 0, height: 0, reason: 'Invalid WebP RIFF signature.' };
  }

  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  let width = 0;
  let height = 0;

  if (chunk === 'VP8X') {
    // Extended WebP: width-1 (24-bit LE at offset 24), height-1 (24-bit LE at offset 27)
    width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
  } else if (chunk === 'VP8 ') {
    // Lossy WebP: keyframe sync bytes 0x9d 0x01 0x2a at offset 23..25
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return { valid: false, width: 0, height: 0, reason: 'Corrupt VP8 keyframe header.' };
    }
    width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
  } else if (chunk === 'VP8L') {
    // Lossless WebP: signature 0x2f at offset 20
    if (bytes[20] !== 0x2f) {
      return { valid: false, width: 0, height: 0, reason: 'Corrupt VP8L header.' };
    }
    const b1 = bytes[21];
    const b2 = bytes[22];
    const b3 = bytes[23];
    const b4 = bytes[24];
    width = 1 + (((b2 & 0x3f) << 8) | b1);
    height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
  } else {
    return { valid: false, width: 0, height: 0, reason: `Unsupported WebP chunk: ${chunk}` };
  }

  if (width < 1 || height < 1 || width > maxWidth || height > 2160) {
    return { valid: false, width, height, reason: `Invalid dimensions ${width}x${height}; max width is ${maxWidth}px.` };
  }

  return { valid: true, width, height };
}

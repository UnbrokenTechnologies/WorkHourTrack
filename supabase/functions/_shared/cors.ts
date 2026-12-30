export function getAllowedOrigins(): string[] {
  const raw = Deno.env.get('WORKHOURTRACK_ALLOWED_ORIGINS') ?? 'http://127.0.0.1:3000,http://localhost:3000';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = getAllowedOrigins();
  const matched = allowed.includes(origin) ? origin : allowed[0] ?? 'http://127.0.0.1:3000';
  return {
    'Access-Control-Allow-Origin': matched,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-request-id, x-bootstrap-token, x-cron-secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}

import { buildCorsHeaders } from './cors.ts';

export function jsonResponse(
  req: Request,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(req),
      ...extraHeaders,
    },
  });
}

export function errorResponse(
  req: Request,
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: Record<string, unknown>,
): Response {
  return jsonResponse(req, status, {
    code,
    message,
    request_id: requestId,
    ...(details ? { details } : {}),
  });
}

import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const variant = request.nextUrl.searchParams.get('variant') === 'thumb' ? 'thumb' : 'full';
  const supabase = await createServerSupabaseClient();

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    return NextResponse.json({ code: 'UNAUTHENTICATED', message: 'Login required.' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

  const edgeRes = await fetch(
    `${supabaseUrl}/functions/v1/view-screenshot?id=${encodeURIComponent(id)}&variant=${variant}`,
    {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: anonKey,
        'x-request-id': crypto.randomUUID(),
      },
      cache: 'no-store',
    },
  );

  if (!edgeRes.ok) {
    const errBody = await edgeRes.text();
    return new NextResponse(errBody, {
      status: edgeRes.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });
  }

  const bytes = await edgeRes.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

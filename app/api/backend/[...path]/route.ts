import { NextRequest } from 'next/server';

import { createClient } from '@/utils/supabase/server';

type RouteContext = {
  params: Promise<{
    path: string[];
  }>;
};

const getAccessToken = async (request: NextRequest) => {
  const explicitToken = request.headers.get('x-supabase-access-token');

  if (explicitToken) {
    return explicitToken;
  }

  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  return session?.access_token ?? null;
};

const proxyRequest = async (request: NextRequest, context: RouteContext) => {
  const accessToken = await getAccessToken(request);

  if (!accessToken) {
    return Response.json(
      {
        code: 'UNAUTHORIZED',
        message: 'No active Supabase session.',
      },
      { status: 401 },
    );
  }

  const { path } = await context.params;
  // Call the local Next.js API routes directly (prefix with /api/)
  const internalPath = `/api/${path.join('/')}`;
  const internalUrl = new URL(internalPath, request.nextUrl.origin);
  internalUrl.search = request.nextUrl.search;

  let body: string | undefined;

  if (!['GET', 'HEAD'].includes(request.method)) {
    const requestBody = await request.text();
    body = requestBody || undefined;
  }

  try {
    const response = await fetch(internalUrl, {
      body,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': request.headers.get('content-type') ?? 'application/json',
      },
      method: request.method,
    });
    const responseBody = await response.text();
    const headers = new Headers();
    const contentType = response.headers.get('content-type');

    if (contentType) {
      headers.set('content-type', contentType);
    }

    return new Response(responseBody || null, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  } catch (error) {
    return Response.json(
      {
        code: 'BACKEND_UNREACHABLE',
        message: `Unable to reach API: ${error instanceof Error ? error.message : 'Unknown error'}`,
      },
      { status: 502 },
    );
  }
};

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const PUT = proxyRequest;
export const DELETE = proxyRequest;

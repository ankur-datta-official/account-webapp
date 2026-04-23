import { NextRequest } from 'next/server';

import { createClient } from '@/utils/supabase/server';

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';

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
  const backendUrl = new URL(`/${path.join('/')}`, apiBaseUrl);
  backendUrl.search = request.nextUrl.search;

  let body: string | undefined;

  if (!['GET', 'HEAD'].includes(request.method)) {
    const requestBody = await request.text();
    body = requestBody || undefined;
  }

  try {
    const response = await fetch(backendUrl, {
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
  } catch {
    return Response.json(
      {
        code: 'BACKEND_UNREACHABLE',
        message: `Unable to reach backend API at ${apiBaseUrl}.`,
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

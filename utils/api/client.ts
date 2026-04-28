export type ApiErrorCategory =
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'SERVER_ERROR'
  | 'BACKEND_UNREACHABLE'
  | 'REQUEST_FAILED';

export class ApiClientError extends Error {
  category: ApiErrorCategory;
  path: string;
  status: number;

  constructor({
    category,
    message,
    path,
    status,
  }: {
    category: ApiErrorCategory;
    message: string;
    path: string;
    status: number;
  }) {
    super(message);
    this.name = 'ApiClientError';
    this.category = category;
    this.path = path;
    this.status = status;
  }
}

const getCategory = (status: number): ApiErrorCategory => {
  if (status === 401 || status === 403) {
    return 'UNAUTHORIZED';
  }

  if (status === 404) {
    return 'NOT_FOUND';
  }

  if (status === 502) {
    return 'BACKEND_UNREACHABLE';
  }

  if (status >= 500) {
    return 'SERVER_ERROR';
  }

  return 'REQUEST_FAILED';
};

const getResponseMessage = async (response: Response, fallback: string) => {
  try {
    const body = (await response.json()) as {
      message?: string | string[];
    };

    if (Array.isArray(body.message)) {
      return body.message.join(' ');
    }

    return body.message || fallback;
  } catch {
    return fallback;
  }
};

export type ApiRequestInit = RequestInit & {
  accessToken?: string;
};

export const apiRequest = async <T>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> => {
  let response: Response;
  const { accessToken, headers, ...requestInit } = init;

  // Build absolute URL for server-side, relative for client-side
  const isServer = typeof window === 'undefined';
  const baseUrl = isServer
    ? (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000')
    : '';
  const url = `${baseUrl}/api${path}`;

  if (process.env.NODE_ENV !== 'production' && isServer) {
    console.log('[api] server-side fetch:', url);
  }

  try {
    response = await fetch(url, {
      ...requestInit,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { 'Authorization': `Bearer ${accessToken}` } : {}),
        ...headers,
      },
    });
  } catch (error) {
    const apiError = new ApiClientError({
      category: 'BACKEND_UNREACHABLE',
      message: 'API is unreachable. Please check your connection.',
      path,
      status: 0,
    });

    if (process.env.NODE_ENV !== 'production') {
      console.warn('[api] request failed before response', { error, path, url, isServer });
    }

    throw apiError;
  }

  if (!response.ok) {
    const category = getCategory(response.status);
    const message = await getResponseMessage(
      response,
      `API request failed (${response.status})`,
    );

    if (process.env.NODE_ENV !== 'production') {
      console.warn('[api] request failed', {
        category,
        message,
        path,
        url,
        status: response.status,
        hasAccessToken: !!accessToken,
      });
    }

    throw new ApiClientError({
      category,
      message,
      path,
      status: response.status,
    });
  }

  return response.json() as Promise<T>;
};

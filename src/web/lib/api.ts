export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let response: Response;
  const raw = body instanceof Blob;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'x-office-shadows': '1', ...(body === undefined ? {} : { 'content-type': raw ? body.type : 'application/json' }), ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(0, 'offline', 'No connection to the server. Try again');
  }
  const data = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
  if (!response.ok) throw new ApiError(response.status, data.code ?? 'error', data.message ?? 'The server did not accept that');
  return data as T;
}

/** Floor plans need a session, so they are fetched here and shown from memory. */
export async function planImage(floorId: string, token?: string): Promise<Blob> {
  const response = await fetch(`/api/plans/${encodeURIComponent(floorId)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new ApiError(response.status, 'no_plan', 'The floor plan did not load');
  return response.blob();
}
/** Squad photos are for that squad and the host only, so they are fetched with the session too. */
export async function photoImage(id: string, token?: string): Promise<Blob> {
  const response = await fetch(`/api/photo/${encodeURIComponent(id)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new ApiError(response.status, 'no_photo', 'The squad photo did not load');
  return response.blob();
}
export const loadPlan = async (floorId: string, token?: string): Promise<string> => URL.createObjectURL(await planImage(floorId, token));

import { ZodError } from 'zod';
import { GameError } from './engine/state.ts';

/** Turns any failure into something safe and readable. Unexpected errors are logged, never shown. */
export function describeError(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof GameError) return { status: 409, code: error.code, message: error.message };
  if (error instanceof ZodError) return { status: 400, code: 'invalid', message: error.issues[0]?.message ?? 'Check what you entered' };
  const status = (error as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) return { status, code: 'request', message: status === 429 ? 'Too many attempts. Wait a minute' : 'The request was not accepted' };
  console.error('Unexpected error:', error);
  return { status: 500, code: 'server', message: 'Something went wrong on the server. Try again' };
}

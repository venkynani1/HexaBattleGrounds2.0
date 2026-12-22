import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const blankIsUnset = (v: unknown) => (v === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankIsUnset, schema.optional());

const EnvSchema = z.object({
  PORT: z.preprocess(blankIsUnset, z.coerce.number().int().min(0).max(65535).default(3000)),
  HOST: z.preprocess(blankIsUnset, z.string().default('0.0.0.0')),
  DATABASE_URL: optional(z.string().url()),
  DATA_DIR: z.preprocess(blankIsUnset, z.string().default('./data')),
  HOST_PASSWORD: optional(z.string().min(12, 'Use at least 12 characters')),
  PUBLIC_URL: optional(z.string().url()),
  TRUST_PROXY: z.preprocess(blankIsUnset, z.coerce.number().int().min(0).max(5).default(0)),
  RETENTION_DAYS: z.preprocess(blankIsUnset, z.coerce.number().int().min(1).max(365).default(30)),
});

export interface Env {
  port: number;
  host: string;
  databaseUrl: string | undefined;
  dataDir: string;
  hostPassword: string;
  /** True when nobody set a password, so the one printed at start-up is the only way in. */
  generatedPassword: boolean;
  publicUrl: string | undefined;
  /** How many proxies sit in front of the server. Only their entries in X-Forwarded-For are believed. */
  trustProxy: number;
  retentionDays: number;
}

export function readEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Check these settings:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT, host: e.HOST, databaseUrl: e.DATABASE_URL, dataDir: e.DATA_DIR,
    hostPassword: e.HOST_PASSWORD ?? randomBytes(9).toString('base64url'), generatedPassword: !e.HOST_PASSWORD,
    publicUrl: e.PUBLIC_URL?.replace(/\/$/, ''), trustProxy: e.TRUST_PROXY, retentionDays: e.RETENTION_DAYS,
  };
}

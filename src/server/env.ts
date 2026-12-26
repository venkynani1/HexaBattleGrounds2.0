import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const blankIsUnset = (v: unknown) => (v === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankIsUnset, schema.optional());

const EnvSchema = z.object({
  PORT: z.preprocess(blankIsUnset, z.coerce.number().int().min(0).max(65535).default(3000)),
  HOST: z.preprocess(blankIsUnset, z.string().default('0.0.0.0')),
  DATABASE_URL: optional(z.string().url()),
  DATA_DIR: z.preprocess(blankIsUnset, z.string().default('./data')),
  HOST_PASSWORD: optional(z.string().min(4, 'Use at least 4 characters')),
  PUBLIC_URL: optional(z.string().url()),
  TRUST_PROXY: z.preprocess(blankIsUnset, z.coerce.number().int().min(0).max(5).default(0)),
  SEVERAL_SERVERS: z.preprocess(blankIsUnset, z.enum(['0', '1']).default('0')),
  CONNECTION_SECONDS: optional(z.coerce.number().int().min(5).max(86_400)),
  PHOTO_HOURS: z.preprocess(blankIsUnset, z.coerce.number().int().min(1).max(72).default(24)),
  CAMPUS_TEMPLATES: z.preprocess(blankIsUnset, z.string().default('./campus-templates')),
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
  /** Photos of surprise events are deleted after this many hours, whatever happens to their match. */
  photoHours: number;
  /** A folder with campus files that the Game Master can load as drafts. It may be missing. */
  templatesDir: string;
  /** Share one match between several copies of the server, through the database. */
  severalServers: boolean;
  /** Have phones reconnect this often, for hosts that cut long connections. */
  rotateMs: number | undefined;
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
    publicUrl: e.PUBLIC_URL?.replace(/\/$/, ''), trustProxy: e.TRUST_PROXY, retentionDays: e.RETENTION_DAYS, photoHours: e.PHOTO_HOURS, templatesDir: e.CAMPUS_TEMPLATES,
    severalServers: e.SEVERAL_SERVERS === '1', rotateMs: e.CONNECTION_SECONDS && e.CONNECTION_SECONDS * 1000,
  };
}

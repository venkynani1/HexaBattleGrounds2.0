import { z } from 'zod';
import { CampusSchema } from '../../shared/campus.ts';
import type { Campus } from '../../shared/campus.ts';

/*
 * A campus with its plan images in one file, for backups and for moving to another server. Station codes stay out:
 * they are secrets of the server that printed them.
 */

export type Plans = Record<string, string>;
const FORMAT = 'office-shadows-campus';
const FileSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(1),
  campus: CampusSchema,
  plans: z.record(z.string(), z.string().regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/)).default({}),
});

export function readCampusFile(text: string): { campus: Campus; plans: Plans } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That is not a campus file'); }
  if ((data as { format?: unknown } | null)?.format !== FORMAT) throw new Error('That is not a campus file');
  const file = FileSchema.safeParse(data);
  if (!file.success) throw new Error(`The campus file has a mistake: ${file.error.issues[0]!.message}`);
  return file.data;
}

export const writeCampusFile = (campus: Campus, plans: Plans): string => JSON.stringify({ format: FORMAT, version: 1, campus, plans });

/** Done by hand because the page's security policy does not let it fetch data addresses. */
export function planBlob(url: string): Blob {
  const [head, body] = url.split(',') as [string, string];
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: head.slice(5, head.indexOf(';')) });
}

export const planUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.addEventListener('load', () => resolve(reader.result as string));
  reader.addEventListener('error', () => reject(new Error('A floor plan could not be read')));
  reader.readAsDataURL(blob);
});

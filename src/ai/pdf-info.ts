/**
 * What can be said about a PDF before it is sent: whether it is one, whether it needs a password, and how many pages it has.
 * Limits and the number of tokens of a page are those of Anthropic's documentation (PDF support, request size limits; read
 * on January 1, 2027): at most 600 pages and 128 MB in one request, and 1,500 to 3,000 tokens of text plus at most 1,568 for
 * the picture of each page. Nodal stops earlier, at 30 MB, because the browser holds the file several times over.
 */
import { sniff } from '../io/import/kinds';

export const PDF_LIMITS = { bytes: 30e6, pages: 600, low: 1500, high: 3000 + 1568 };
export interface PdfInfo { pages: number | null }
export class FileError extends Error {}

async function inflate(bytes: Uint8Array): Promise<string> {
  try { const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')), r = s.getReader(), out: Uint8Array[] = []; let n = 0; try { for (;;) { const { done, value } = await r.read(); if (done) break; out.push(value); n += value.length; if (n > 20e6) break; } } catch { /* some writers leave bytes behind the stream: what came before counts */ } const a = new Uint8Array(n); let o = 0; for (const c of out) { a.set(c, o); o += c.length; } return new TextDecoder('latin1').decode(a); } catch { return ''; }
}
/** Looked at before the file is read: a file above the limit never gets into memory. */
export function pdfSize(bytes: number): void { if (bytes > PDF_LIMITS.bytes) throw new FileError(`This PDF is ${Math.round(bytes / 1e6)} MB. At most ${PDF_LIMITS.bytes / 1e6} MB can be attached: print only the pages that matter to a new PDF.`); }
/** Throws a FileError with a plain message when the file cannot be sent. */
export async function pdfInfo(buf: ArrayBuffer): Promise<PdfInfo> {
  if (buf.byteLength === 0) throw new FileError('This PDF is empty.');
  pdfSize(buf.byteLength);
  const bytes = new Uint8Array(buf), t = new TextDecoder('latin1').decode(bytes), at = t.slice(0, 1100).indexOf('%PDF-');
  if (at < 0) { const real = sniff(buf); throw new FileError(real ? `This is not a PDF but ${real.kind}, although its name ends in .pdf. Rename it and attach it again.` : 'This is not a PDF, although its name says so.'); }
  if (!t.slice(-3000).includes('%%EOF')) throw new FileError('This PDF ends too early: it is damaged or was not downloaded completely.');
  // The entry stands in the trailer or in the dictionary of a cross-reference stream, never inside a compressed part.
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(t)) throw new FileError('This PDF is protected. Claude cannot read protected files: open it, print it to a new PDF, and attach that one.');
  const page = /\/Type\s*\/Page(?![A-Za-z])/g, count = (s: string) => s.match(page)?.length ?? 0; let n = count(t);
  // Newer files keep the page records in compressed object streams.
  const os = /\/Type\s*\/ObjStm/g; let m: RegExpExecArray | null, seen = 0;
  while ((m = os.exec(t)) && seen++ < 5000) { const s = t.indexOf('stream', m.index); if (s < 0 || s - m.index > 2000) continue; let b = s + 6; if (t[b] === '\r') b++; if (t[b] === '\n') b++; const e = t.indexOf('endstream', b); if (e < 0) continue; n += count(await inflate(bytes.subarray(b, e))); }
  if (n > PDF_LIMITS.pages) throw new FileError(`This PDF has ${n.toLocaleString('en-US')} pages. Claude reads at most ${PDF_LIMITS.pages} at once: print only the pages that matter to a new PDF.`);
  return { pages: n || null };
}
const k = (n: number): string => (n >= 1e6 ? `${Number((n / 1e6).toPrecision(2))} million` : (Math.round(n / 1000) * 1000).toLocaleString('en-US'));
/** “About 36,000 to 110,000 tokens”. */
export const pdfTokens = (pages: number): string => `about ${k(pages * PDF_LIMITS.low)} to ${k(pages * PDF_LIMITS.high)} tokens`;
/** What a request with this PDF costs, and a warning when it may not fit the model. */
export function pdfNote(pages: number | null): string {
  if (!pages) return 'The number of pages could not be counted. A page takes 1,500 to 4,600 tokens.';
  return `${pages} ${pages === 1 ? 'page' : 'pages'}, ${pdfTokens(pages)}${pages * PDF_LIMITS.high > 900_000 ? '. That may be more than the model can take at once (1 million)' : ''}`;
}

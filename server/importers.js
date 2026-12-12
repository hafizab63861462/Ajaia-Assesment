import mammoth from 'mammoth';
import { marked } from 'marked';
import { extname } from 'node:path';
import { sanitizeDocHtml } from './sanitize.js';

export const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.docx'];

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Convert an uploaded file into editor HTML.
 * @returns {{ title: string, html: string }}
 */
export async function fileToHtml(originalName, buffer) {
  const ext = extname(originalName).toLowerCase();
  const title = originalName.slice(0, originalName.length - ext.length).trim() || 'Imported document';
  if (ext === '.txt') {
    const text = buffer.toString('utf8');
    const html = text
      .split(/\r?\n\s*\r?\n/)
      .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`)
      .join('');
    return { title, html: sanitizeDocHtml(html) };
  }
  if (ext === '.md') {
    return { title, html: sanitizeDocHtml(await marked.parse(buffer.toString('utf8'))) };
  }
  if (ext === '.docx') {
    let value;
    try {
      ({ value } = await mammoth.convertToHtml({ buffer }));
    } catch {
      const err = new Error('Could not read this .docx file.');
      err.status = 400;
      throw err;
    }
    return { title, html: sanitizeDocHtml(value) };
  }
  const err = new Error(`Unsupported file type "${ext || 'none'}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
  err.status = 415;
  throw err;
}

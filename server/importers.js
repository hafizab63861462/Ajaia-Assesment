import mammoth from 'mammoth';
import { marked } from 'marked';
import { extname } from 'node:path';

export const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.docx'];

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Strip anything executable. The editor's schema drops unknown nodes on load as well. */
function stripDangerous(html) {
  return html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '');
}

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
    return { title, html };
  }
  if (ext === '.md') {
    return { title, html: stripDangerous(await marked.parse(buffer.toString('utf8'))) };
  }
  if (ext === '.docx') {
    const { value } = await mammoth.convertToHtml({ buffer });
    return { title, html: stripDangerous(value) };
  }
  const err = new Error(`Unsupported file type "${ext || 'none'}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
  err.status = 415;
  throw err;
}

import sanitizeHtml from 'sanitize-html';

/** Tags the TipTap StarterKit editor produces (links are disabled in the editor). */
export const ALLOWED_TAGS = [
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's',
  'code', 'pre', 'blockquote', 'ul', 'ol', 'li',
];

const OPTIONS = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: { ol: ['start'] },
  allowedSchemes: [],
  allowedSchemesByTag: {},
  allowProtocolRelative: false,
  // Drop disallowed tags but keep their text; script/style/etc. lose their contents too.
  disallowedTagsMode: 'discard',
};

/** Allow-list sanitiser for every piece of document HTML that is stored. */
export function sanitizeDocHtml(html) {
  return sanitizeHtml(String(html ?? ''), OPTIONS);
}

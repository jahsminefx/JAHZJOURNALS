const sanitizeHtml = require('sanitize-html');

const EDITORIAL_ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'span', 'strong', 'em', 'b', 'i', 'u', 's',
  'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'blockquote', 'code', 'pre', 'hr', 'br', 'a', 'div', 'img', 'time',
  'figure', 'figcaption', 'sup', 'sub',
];

const EDITORIAL_ALLOWED_ATTRIBUTES = {
  a: ['href', 'title', 'target', 'rel', 'id', 'class'],
  img: ['src', 'alt', 'title', 'width', 'height', 'class', 'id'],
  time: ['datetime', 'class', 'id'],
  th: ['colspan', 'rowspan', 'scope', 'class', 'id'],
  td: ['colspan', 'rowspan', 'class', 'id'],
  '*': ['id', 'class'],
};

function sanitizeEditorialHtml(dirtyHtml) {
  if (!dirtyHtml) return '';
  return sanitizeHtml(String(dirtyHtml), {
    allowedTags: EDITORIAL_ALLOWED_TAGS,
    allowedAttributes: EDITORIAL_ALLOWED_ATTRIBUTES,
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      img: ['http', 'https'],
      a: ['http', 'https', 'mailto'],
    },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: {
      a: (tagName, attribs) => {
        const href = String(attribs.href || '').trim();
        // Relative routes such as /risk-calculator remain intact; add rel="noopener noreferrer" for _blank
        const nextAttribs = { ...attribs };
        if (nextAttribs.target === '_blank') {
          nextAttribs.rel = 'noopener noreferrer';
        }
        if (href && /^javascript:/i.test(href)) {
          nextAttribs.href = '#';
        }
        return { tagName, attribs: nextAttribs };
      },
    },
  });
}

function escapeJsonLd(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function isSafeImageUrl(url) {
  if (url === null || url === undefined || String(url).trim() === '') return true;
  const trimmed = String(url).trim();
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

module.exports = {
  sanitizeEditorialHtml,
  escapeJsonLd,
  isSafeImageUrl,
};

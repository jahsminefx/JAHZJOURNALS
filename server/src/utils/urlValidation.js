/**
 * Shared safe URL validator for user/mentor/payout external links.
 * Rejects dangerous URI schemes (javascript:, data:, vbscript:, file:) and malformed inputs.
 */
const sanitizeExternalUrl = (rawUrl, { allowRelative = false, fieldName = 'URL' } = {}) => {
  if (rawUrl === undefined || rawUrl === null) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;

  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    const err = new Error(`${fieldName} uses an unsupported or unsafe URI scheme.`);
    err.statusCode = 400;
    throw err;
  }

  if (allowRelative && trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.includes('\\')) {
      const err = new Error(`${fieldName} must be a valid URL or application path.`);
      err.statusCode = 400;
      throw err;
    }
    return trimmed;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    const err = new Error(`${fieldName} must be a valid HTTP or HTTPS URL.`);
    err.statusCode = 400;
    throw err;
  }

  const allowedProtocols = process.env.NODE_ENV === 'production'
    ? ['https:']
    : ['https:', 'http:'];

  if (!allowedProtocols.includes(parsed.protocol)) {
    const err = new Error(
      process.env.NODE_ENV === 'production'
        ? `${fieldName} must use HTTPS.`
        : `${fieldName} must use HTTPS or HTTP.`
    );
    err.statusCode = 400;
    throw err;
  }

  return parsed.toString();
};

module.exports = { sanitizeExternalUrl };

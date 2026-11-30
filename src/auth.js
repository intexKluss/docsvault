import crypto from 'node:crypto';

export function wsAuthOk(req) {
  var expectedToken = (process.env.API_TOKEN || '').trim();
  if (!expectedToken) {
    return true;
  }

  return tokensMatch(extractToken(req), expectedToken);
}

export function requireToken(req, res, next) {
  if (wsAuthOk(req)) {
    return next();
  }

  res.status(401).json({ error: 'Unauthorized' });
}

function extractToken(req) {
  var authorization = req.headers.authorization;
  if (authorization) {
    var bearerMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch) {
      return bearerMatch[1].trim();
    }
  }

  // EventSource cannot set headers, so ?token= is accepted too
  if (req.query && typeof req.query.token === 'string') {
    return req.query.token;
  }

  // ws upgrade requests have no req.query
  var queryStart = req.url.indexOf('?');
  if (queryStart === -1) {
    return null;
  }

  return new URLSearchParams(req.url.slice(queryStart + 1)).get('token');
}

// equal length hashes keep the comparison from leaking content or length
function tokensMatch(presentedToken, expectedToken) {
  if (!presentedToken) {
    return false;
  }

  var presentedHash = crypto.createHash('sha256').update(presentedToken).digest();
  var expectedHash = crypto.createHash('sha256').update(expectedToken).digest();
  return crypto.timingSafeEqual(presentedHash, expectedHash);
}

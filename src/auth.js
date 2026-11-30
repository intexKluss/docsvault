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

  // EventSource kann keine header setzen, darum auch ?token=
  if (req.query && typeof req.query.token === 'string') {
    return req.query.token;
  }

  // ws-upgrade-requests haben kein req.query
  var queryStart = req.url.indexOf('?');
  if (queryStart === -1) {
    return null;
  }

  return new URLSearchParams(req.url.slice(queryStart + 1)).get('token');
}

// konstante laufzeit gegen timing-angriffe
function tokensMatch(presentedToken, expectedToken) {
  if (!presentedToken || presentedToken.length !== expectedToken.length) {
    return false;
  }

  var difference = 0;
  for (var charIndex = 0; charIndex < expectedToken.length; charIndex++) {
    difference |= presentedToken.charCodeAt(charIndex) ^ expectedToken.charCodeAt(charIndex);
  }
  return difference === 0;
}

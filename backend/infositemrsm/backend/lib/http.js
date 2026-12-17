export function sendJson(response, status, body, headers = {}) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(headers)) {
    response.setHeader(name, value);
  }
  response.end(JSON.stringify(body));
}

export function applyCors(request, response) {
  const origin = request.headers.origin;
  const allowedOrigins = new Set([
    'https://infositemrsm.vercel.app',
    ...(process.env.FRONTEND_ORIGINS || '')
      .split(',')
      .map((item) => item.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  ]);

  if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ''))) {
    sendJson(response, 403, { error: 'Origin is not allowed.' });
    return false;
  }
  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
  response.setHeader('Access-Control-Max-Age', '600');

  if (request.method === 'OPTIONS') {
    response.statusCode = 204;
    response.end();
    return false;
  }
  return true;
}

export function allowMethods(request, response, methods) {
  response.setHeader('Allow', methods.join(', '));
  if (!methods.includes(request.method)) {
    sendJson(response, 405, { error: 'Method not allowed.' });
    return false;
  }
  return true;
}

export function readBearerToken(request) {
  const authorization = request.headers.authorization || '';
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  return match ? match[1] : null;
}

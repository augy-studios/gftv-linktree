// The request and response helpers the email routes use. They follow the
// GFTV convention: errors go out as a short code ({ ok: false, error:
// "code_wrong" }) that the page looks up under error.<code> in its own
// language. If the project has its own helpers with the same behaviour, the
// routes can import those instead.
//
// Cross-site requests are refused by three things together: SameSite=Strict
// cookies, an Origin check on every POST, and a JSON content type, which a
// plain HTML form cannot send.

import { siteOrigin, logTag } from './config.js';

const MAX_BODY_BYTES = 16 * 1024;

// One request header as a string, or '' when it is missing.
export function headerText(request, name) {
  const value = request.headers[name];
  if (value === undefined || value === null) {
    return '';
  }
  return String(value);
}

export function errorDetail(cause) {
  if (cause && typeof cause.message === 'string') {
    return cause.message;
  }
  return cause;
}

export function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(body));
}

export function ok(response, data = {}) {
  send(response, 200, { ok: true, ...data });
}

export function fail(response, status, error, extra = {}) {
  send(response, status, { ok: false, error, ...extra });
}

// Wraps a route so anything thrown becomes a plain 500 with no detail sent.
export function route(name, handler) {
  return async (request, response) => {
    try {
      await handler(request, response);
    } catch (cause) {
      console.error(`${logTag()} ${name}:`, errorDetail(cause));
      if (!response.headersSent) {
        fail(response, 500, 'server_error');
      }
    }
  };
}

// `vercel dev` on localhost, where SITE_URL is still the production origin.
function isLocalDev(origin) {
  if (process.env.VERCEL_ENV === 'production' || typeof origin !== 'string') {
    return false;
  }
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

// Method, origin and content type in one call at the top of a route.
// Returns true when the request has been answered and the route must stop.
export function guard(request, response, methods) {
  if (!methods.includes(request.method)) {
    response.setHeader('Allow', methods.join(', '));
    fail(response, 405, 'method_not_allowed');
    return true;
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    return false;
  }
  const origin = request.headers.origin;
  if (origin !== siteOrigin() && !isLocalDev(origin)) {
    fail(response, 403, 'bad_origin');
    return true;
  }
  const contentType = headerText(request, 'content-type').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    fail(response, 415, 'bad_content_type');
    return true;
  }
  return false;
}

function readStream(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

// The JSON body as an object, or null after answering 400. Vercel parses
// JSON bodies itself; the stream is read only when it has not.
export async function readJson(request, response) {
  try {
    let body = request.body;
    if (body === undefined) {
      body = await readStream(request);
    }
    if (Buffer.isBuffer(body)) {
      body = body.toString('utf8');
    }
    if (body === '') {
      body = {};
    } else if (typeof body === 'string') {
      body = JSON.parse(body);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body;
  } catch {
    fail(response, 400, 'bad_request');
    return null;
  }
}

// The caller's address: the first in X-Forwarded-For (set by Vercel), then
// X-Real-IP, then the socket's.
export function clientIp(request) {
  const forwarded = headerText(request, 'x-forwarded-for').split(',')[0].trim();
  if (forwarded) {
    return forwarded;
  }
  const realIp = headerText(request, 'x-real-ip').trim();
  if (realIp) {
    return realIp;
  }
  if (request.socket && request.socket.remoteAddress) {
    return request.socket.remoteAddress;
  }
  return 'unknown';
}

// One cookie's value, or '' when it is missing or cannot be decoded.
export function readCookie(request, name) {
  const header = headerText(request, 'cookie');
  for (const part of header.split(';')) {
    const equalsIndex = part.indexOf('=');
    if (equalsIndex < 0 || part.slice(0, equalsIndex).trim() !== name) {
      continue;
    }
    try {
      return decodeURIComponent(part.slice(equalsIndex + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

// A __Host- cookie: Secure, Path=/, no Domain (no other subdomain can read
// or set it), HttpOnly (no script can read it), SameSite=Strict. Any
// Set-Cookie the response already has is kept.
export function setCookie(response, name, value, maxAgeSeconds) {
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
  const existing = response.getHeader('Set-Cookie');
  let cookies = [];
  if (Array.isArray(existing)) {
    cookies = existing;
  } else if (existing) {
    cookies = [String(existing)];
  }
  response.setHeader('Set-Cookie', [...cookies, cookie]);
}

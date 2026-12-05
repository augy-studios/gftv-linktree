// Runs the email routes (written as Node (request, response) handlers)
// inside Web-standard handlers that take a Request and return a Response:
// Next.js App Router route handlers (app/api/.../route.js), and Vercel
// functions written as `export function POST(request)`.
//
//   import address from '<path>/email/address.js';
//   import { webHandler } from '<path>/email/web.js';
//
//   export const runtime = 'nodejs'; // Next.js: never 'edge'
//   const handler = webHandler(address);
//   export { handler as GET, handler as POST };
//
// The Node.js runtime is needed (the codes use node:crypto's scrypt): a
// route on the Edge runtime will not work. Cookies the routes set (the
// asking browser's cookie, and the session cookie host.signIn sets on
// `response`) arrive on the Response as Set-Cookie headers, so host.signIn
// must set its cookie on `response` (http.js setCookie) rather than through
// a framework helper.

// The Request's headers as Node's request.headers: lowercase names.
function nodeHeaders(webRequest) {
  const headers = {};
  for (const [name, value] of webRequest.headers) {
    headers[name.toLowerCase()] = value;
  }
  return headers;
}

// A response object with the parts of Node's ServerResponse the email
// routes use. finish(status, headers, text) is called once, by end().
function nodeResponse(finish) {
  const stored = new Map();
  return {
    statusCode: 200,
    headersSent: false,
    setHeader(name, value) {
      stored.set(name.toLowerCase(), value);
    },
    getHeader(name) {
      return stored.get(name.toLowerCase());
    },
    end(text) {
      if (this.headersSent) {
        return;
      }
      this.headersSent = true;
      const headers = new Headers();
      for (const [name, value] of stored) {
        if (Array.isArray(value)) {
          for (const each of value) {
            headers.append(name, String(each));
          }
        } else {
          headers.set(name, String(value));
        }
      }
      let body = null;
      if (text !== undefined && text !== null) {
        body = text;
      }
      finish(this.statusCode, headers, body);
    },
  };
}

// (nodeHandler) -> async (Request) => Response
export function webHandler(nodeHandler) {
  return async (webRequest) => {
    const url = new URL(webRequest.url);
    let body;
    if (webRequest.method !== 'GET' && webRequest.method !== 'HEAD') {
      body = await webRequest.text();
    }
    const request = {
      method: webRequest.method,
      url: url.pathname + url.search,
      query: Object.fromEntries(url.searchParams),
      headers: nodeHeaders(webRequest),
      body,
      socket: null,
    };
    let answered = null;
    const response = nodeResponse((status, headers, text) => {
      answered = new Response(text, { status, headers });
    });
    await nodeHandler(request, response);
    if (answered === null) {
      return new Response(JSON.stringify({ ok: false, error: 'server_error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    return answered;
  };
}

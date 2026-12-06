const WORKER_ORIGIN = 'https://left-or-right.christainmichael22.workers.dev';

export async function onRequest(context) {
  const incoming = new URL(context.request.url);
  if (!incoming.pathname.startsWith('/api/') && !incoming.pathname.startsWith('/uploads/')) {
    return new Response('Not found', { status: 404 });
  }

  const target = new URL(incoming.pathname + incoming.search, WORKER_ORIGIN);
  const headers = new Headers(context.request.headers);
  // The Worker validates same-origin writes. The Pages Function is a same-origin
  // browser proxy, so present the upstream Worker origin for that validation.
  headers.set('Origin', WORKER_ORIGIN);

  const upstream = new Request(target, {
    method: context.request.method,
    headers,
    body: ['GET', 'HEAD'].includes(context.request.method) ? undefined : context.request.body,
    redirect: 'manual'
  });

  return fetch(upstream);
}

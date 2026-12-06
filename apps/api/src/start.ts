import http from 'node:http';
import pino from 'pino';

const logger = pino({ level: process.env.LOG_LEVEL ?? 'info' });
const port = Number(process.env.PORT ?? 3000);

// Hostinger requires listen() within 3 seconds.
// Only http and pino are loaded statically (fast).
// The full app is loaded via dynamic import() AFTER listen().
const STARTING_PAGE = '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Meltek</title>'
  + '<body style="margin:0;display:grid;place-items:center;height:100vh;font:15px system-ui,sans-serif;color:#475467;background:#f4f5f7">'
  + '<p>Meltek is starting, one moment…</p></body>';
let handler: http.RequestListener = (req, res) => {
  res.statusCode = 503;
  res.setHeader('Retry-After', '2');
  res.setHeader('Cache-Control', 'no-store');
  // People opening a page get a page that reloads itself; API calls keep the short JSON answer.
  if (!req.url?.startsWith('/api') && req.headers.accept?.includes('text/html')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(STARTING_PAGE);
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ status: 'starting' }));
};

const server = http.createServer((req, res) => handler(req, res));
server.listen(port, '0.0.0.0', () => {
  logger.info({ port }, 'listening, initializing store…');
});

// Load the app AFTER listen() — dynamic import keeps the module graph out of the critical path.
import('./server.js')
  .then(({ createServer }) => createServer())
  .then(({ app, store }) => {
    handler = app;
    logger.info({ store: store.kind }, 'ready');

    // Let Hostinger's LiteSpeed manage the process lifecycle.
    // Do NOT call process.exit() on signals — it kills the process
    // prematurely, causing 503s on subsequent requests.
  })
  .catch((err) => {
    const code = (err as { code?: string }).code;
    const summary = err instanceof Error && err.message.startsWith('MySQL migration statement ')
      ? err.message : `initialization error${code ? ` (${code})` : ''}`;
    logger.error({ err }, `FATAL: createServer failed — ${summary}`);
    process.exit(1);
  });

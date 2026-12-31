import { readFile } from 'node:fs/promises';
import type http from 'node:http';

/** Copper turns round the ring core, each drawn a moment after the one before. */
const TURNS = 28;
const turns = Array.from({ length: TURNS }, (_, i) =>
  `<path d="M100 14 L104 46" transform="rotate(${((i * 360) / TURNS).toFixed(2)} 100 100)" style="animation-delay:${(i * 0.07).toFixed(2)}s"/>`).join('');

// Everything is inside the page: the app's own files are not served yet. The script waits for the server and then opens the
// page that was asked for; the slow refresh is only there for a browser that does not run it.
export const STARTING_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="45"><title>Meltek</title>
<style>
:root{--bg:#f4f5f7;--fg:#101828;--dim:#475467;--core:#c9ced6;--core2:#e4e7ec;--track:#e4e7ec}
[data-theme=dark]{--bg:#151010;--fg:#f5f1f0;--dim:#b9aeac;--core:#4a4241;--core2:#352e2d;--track:#352e2d;color-scheme:dark}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,system-ui,sans-serif;text-align:center}
main{padding:24px;animation:in .5s ease-out both}
.ring{position:relative;width:200px;height:200px;margin:0 auto 22px}
svg{display:block;width:100%;height:100%;overflow:visible}
.turns path{stroke:#c8683a;stroke-width:7;stroke-linecap:round;fill:none;stroke-dasharray:34;stroke-dashoffset:34;animation:wind 3.4s cubic-bezier(.3,.7,.3,1) infinite backwards}
.spark{transform-origin:100px 100px;animation:spin 3.4s linear infinite}
img{position:absolute;left:62px;top:62px;width:76px;height:76px;animation:beat 1.7s ease-in-out infinite}
h1{margin:0;font-size:20px;font-weight:700}
p{margin:4px 0 0;color:var(--dim)}
.bar{width:220px;height:4px;margin:18px auto 0;border-radius:9px;background:var(--track);overflow:hidden}
.bar i{display:block;width:40%;height:100%;border-radius:9px;background:#dc0a0a;animation:slide 1.4s ease-in-out infinite}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
@keyframes wind{0%{stroke-dashoffset:34;opacity:0}1%{opacity:1}10%,82%{stroke-dashoffset:0;opacity:1}94%,100%{stroke-dashoffset:0;opacity:0}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes beat{50%{transform:scale(1.07)}}
@keyframes slide{from{transform:translateX(-110%)}to{transform:translateX(260%)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.turns path{stroke-dashoffset:0}.bar i{width:100%}}
</style></head><body><script>try{var t=localStorage.getItem('meltek-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
<main role="status"><div class="ring"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="70" fill="none" stroke="var(--core2)" stroke-width="30"/><circle cx="100" cy="100" r="70" fill="none" stroke="var(--core)" stroke-width="22"/><circle cx="100" cy="100" r="70" fill="none" stroke="var(--core2)" stroke-width="2"/><g class="turns">${turns}</g><circle class="spark" cx="100" cy="8" r="4.5" fill="#dc0a0a"/></svg><img src="/meltek-logo.png" alt=""></div>
<h1>Meltek is starting</h1><p id="say">Your page opens by itself in a moment.</p><div class="bar"><i></i></div></main>
<script>
setTimeout(function(){document.getElementById('say').textContent='Taking a little longer than usual, still trying…'},20000);
(function ask(){setTimeout(function(){fetch('/',{method:'HEAD',cache:'no-store'}).then(function(r){if(r.ok)location.reload();else ask()},ask)},1000)})();
</script></body></html>`;

/** Answers every request until the app is ready: people get the page above, API calls a short JSON answer. */
export const startingHandler: http.RequestListener = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const wait = (type: string, body: string) => {
    res.statusCode = 503;
    res.setHeader('Retry-After', '2');
    res.setHeader('Content-Type', type);
    res.end(body);
  };
  const json = () => wait('application/json', JSON.stringify({ status: 'starting' }));
  if (req.url === '/meltek-logo.png') {
    readFile(new URL('../../web/dist/meltek-logo.png', import.meta.url)).then(logo => { res.setHeader('Content-Type', 'image/png'); res.end(logo); }, json);
  } else if (!req.url?.startsWith('/api') && req.headers.accept?.includes('text/html')) wait('text/html; charset=utf-8', STARTING_PAGE);
  else json();
};

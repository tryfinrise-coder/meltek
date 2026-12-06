import type { NextFunction, Request, Response } from 'express';

/*
 * The page may load code only from this site; styles and fonts also from Google Fonts.
 * 'unsafe-inline' is for style attributes only (the UI libraries set them); scripts get no such leave.
 */
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com", "img-src 'self' data: blob:", "connect-src 'self'",
  "frame-src 'self'", "frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
].join('; ');

/** Headers on every response, and a refusal of state-changing requests made from another site. */
export function security(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    // Second lock behind the sameSite cookie: browsers label where a request came from.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['sec-fetch-site'] === 'cross-site') {
      res.status(403).json({ error: 'That request came from another site and was refused.' });
      return;
    }
  } else {
    res.setHeader('Content-Security-Policy', CSP);
  }
  next();
}

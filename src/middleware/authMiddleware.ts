import { Request, Response, NextFunction } from 'express';
import { verifyJwt, AccessTokenPayload } from '../services/securityService';
import { persistentDb } from '../services/persistentDb';

export interface AuthenticatedRequest extends Request {
  auth?: AccessTokenPayload;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (token) {
    const decoded = verifyJwt<AccessTokenPayload>(token);
    if (decoded && decoded.type === 'access' && decoded.sub) {
      req.auth = decoded;
    }
  }
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required (missing Bearer token)' });
    return;
  }

  const decoded = verifyJwt<AccessTokenPayload>(token);
  if (!decoded || decoded.type !== 'access' || !decoded.sub) {
    res.status(401).json({ error: 'Invalid or expired access token' });
    return;
  }

  const user = persistentDb.getUserById(decoded.sub);
  if (!user && decoded.role !== 'guest') {
    res.status(401).json({ error: 'Account no longer exists' });
    return;
  }

  req.auth = decoded;
  next();
}

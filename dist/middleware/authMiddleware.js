"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.optionalAuth = optionalAuth;
exports.requireAuth = requireAuth;
const securityService_1 = require("../services/securityService");
const persistentDb_1 = require("../services/persistentDb");
function extractBearer(req) {
    const header = req.headers.authorization || '';
    if (!header.toLowerCase().startsWith('bearer '))
        return null;
    return header.slice(7).trim() || null;
}
function optionalAuth(req, _res, next) {
    const token = extractBearer(req);
    if (token) {
        const decoded = (0, securityService_1.verifyJwt)(token);
        if (decoded && decoded.type === 'access' && decoded.sub) {
            req.auth = decoded;
        }
    }
    next();
}
function requireAuth(req, res, next) {
    const token = extractBearer(req);
    if (!token) {
        res.status(401).json({ error: 'Authentication required (missing Bearer token)' });
        return;
    }
    const decoded = (0, securityService_1.verifyJwt)(token);
    if (!decoded || decoded.type !== 'access' || !decoded.sub) {
        res.status(401).json({ error: 'Invalid or expired access token' });
        return;
    }
    const user = persistentDb_1.persistentDb.getUserById(decoded.sub);
    if (!user && decoded.role !== 'guest') {
        res.status(401).json({ error: 'Account no longer exists' });
        return;
    }
    req.auth = decoded;
    next();
}

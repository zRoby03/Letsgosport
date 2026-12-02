const { createHash } = require('node:crypto');

// Bounded, process-local counters. Multi-instance deployments need a shared store.
function createKeyLimiter(limit, windowMs, maxKeys = 10000) {
    const entries = new Map();
    return key => {
        const now = Date.now();
        for (const [id, entry] of entries) if (entry.until <= now) entries.delete(id);
        const id = createHash('sha256').update(String(key)).digest('hex');
        let entry = entries.get(id);
        if (!entry) {
            if (entries.size >= maxKeys) return false;
            entries.set(id, entry = { count: 0, until: now + windowMs });
        }
        return ++entry.count <= limit;
    };
}

function allowedOrigin(origin, expected) {
    try {
        return ['http:', 'https:'].includes(new URL(origin).protocol)
            && new URL(origin).origin === new URL(expected).origin;
    } catch { return false; }
}

function protectRequests(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const expected = process.env.PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
    const origin = req.get('origin');
    if (req.get('sec-fetch-site') === 'cross-site'
        || (origin ? !allowedOrigin(origin, expected) : req.get('x-lgs-request') !== '1')) {
        return res.status(403).json({ errore: 'Origine della richiesta non consentita.' });
    }
    next();
}

function canOfferCall(user, targetId, call) {
    return Number.isSafeInteger(targetId) && targetId > 0 && user.id !== targetId
        && (call ? call.participants.has(user.id) && call.participants.has(targetId)
            : user.ruolo === 'ADMIN');
}

module.exports = { allowedOrigin, canOfferCall, createKeyLimiter, protectRequests };

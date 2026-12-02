const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowedOrigin, canOfferCall, createKeyLimiter, protectRequests } = require('../utils/security');
const { CallRegistry } = require('../utils/socket-security');
const { validateRegistration } = require('../utils/validation');

test('only admins initiate calls; an invited user can renegotiate only that existing call', () => {
    const calls = new CallRegistry();
    for (const ruolo of ['COACH', 'PARTNER']) assert.equal(canOfferCall({ id: 2, ruolo }, 1), false);
    assert.equal(canOfferCall({ id: 1, ruolo: 'ADMIN' }, 2), true);
    const call = calls.start(1, 2);
    assert.equal(canOfferCall({ id: 2, ruolo: 'PARTNER' }, 1, call), true);
    assert.equal(canOfferCall({ id: 3, ruolo: 'PARTNER' }, 1, call), false);
    assert.equal(calls.start(2, 1).initiatorId, 1);
    calls.end(1, 2);
    assert.equal(canOfferCall({ id: 2, ruolo: 'COACH' }, 1, calls.get(1, 2)), false);
});

test('CSRF rejects cross-origin and missing-origin mutations without the custom header', () => {
    function check(headers, method = 'POST') {
        let status, passed = false;
        const req = { method, protocol: 'https', get: name => headers[name] || (name === 'host' ? 'sport.example' : undefined) };
        const res = { set() {}, status(value) { status = value; return this; }, json() {} };
        protectRequests(req, res, () => { passed = true; });
        return { status, passed };
    }
    assert.equal(check({ origin: 'https://evil.example' }).status, 403);
    assert.equal(check({}).status, 403);
    assert.equal(check({ 'x-lgs-request': '1', 'sec-fetch-site': 'cross-site' }).status, 403);
    assert.equal(check({ 'x-lgs-request': '1' }).passed, true);
    assert.equal(check({ origin: 'https://sport.example' }).passed, true);
    assert.equal(check({}, 'GET').passed, true);
    assert.equal(allowedOrigin('null', 'https://sport.example'), false);
    assert.equal(allowedOrigin('https://sport.example.evil.test', 'https://sport.example'), false);
});

test('limits are shared by key, bounded, and expire', t => {
    let now = 100;
    t.mock.method(Date, 'now', () => now);
    const allow = createKeyLimiter(2, 1000, 2);
    assert.equal(allow('user1'), true);
    assert.equal(allow('user1'), true);
    assert.equal(allow('user1'), false);
    assert.equal(allow('user2'), true);
    assert.equal(allow('user3'), false);
    now = 1101;
    assert.equal(allow('user1'), true);
});

test('registration rejects passwords beyond bcrypt byte limit including Unicode', () => {
    const data = { nome: 'Nome', cognome: 'Cognome', email: 'test@example.test', recaptchaToken: 'synthetic-token' };
    assert.ok(validateRegistration({ ...data, password: 'é'.repeat(37) }).error);
    assert.ok(validateRegistration({ ...data, password: 'a'.repeat(72) }).value);
    assert.ok(validateRegistration({ ...data, password: 'a'.repeat(73) }).error);
});

// Esercita soglie, guasti e revoche con consumi di pochi byte, senza contattare Cloudflare.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const axios = require('axios');
const { TurnTrafficBudget, readConfig, monthPeriod, readCloudflareUsage,
    revokeCloudflareCredential } = require('../config/turn-traffic');

const keyId = 'a'.repeat(32);
const env = { CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32), CLOUDFLARE_ANALYTICS_API_TOKEN: 'analytics-private',
    TURN_KEY_ID: keyId, TURN_KEY_API_TOKEN: 'turn-private', TURN_TRAFFIC_LIMIT_BYTES: '100' };
const servers = username => [{ urls: ['turn:turn.cloudflare.com:3478'], username, credential: 'never-persist-this' }];

class MemoryStore {
    constructor() { this.months = new Map(); this.credentials = []; }
    key(config, period) { return config.scope + period.start; }
    async read(config, period) { return this.months.get(this.key(config, period)) || null; }
    async saveUsage(config, period, usedBytes, now) {
        const key = this.key(config, period);
        const usage = { usedBytes: Math.max(this.months.get(key)?.usedBytes || 0, usedBytes), checkedAt: now, failed: false };
        this.months.set(key, usage);
        return usage;
    }
    async markFailed(config, period) {
        const key = this.key(config, period);
        this.months.set(key, { ...this.months.get(key), failed: true });
    }
    async register(config, period, userId, usernames, expiresAt, now) {
        const row = await this.read(config, period);
        if (!row || row.failed || row.usedBytes >= config.newCallsBytes || now - row.checkedAt > config.maxAgeMs) {
            throw Object.assign(new Error('race'), { code: 'TURN_TRAFFIC_NEW_CALLS_BLOCKED' });
        }
        usernames.forEach(username => this.credentials.push({ keyId: config.keyId, username, userId, expiresAt }));
    }
    async active(config, now) { return this.credentials.filter(row => !row.revoked && row.expiresAt > now); }
    async markRevoked(config, credential) { credential.revoked = true; }
    async cleanExpired(config, now) { this.credentials = this.credentials.filter(row => row.expiresAt > now); }
}

function context(options = {}) {
    let now = Date.UTC(2026, 10, 19, 12), used = 0, analyticsDown = false, revokeDown = false;
    const store = options.store || new MemoryStore();
    const revoked = [], stoppedUsers = [];
    const budget = new TurnTrafficBudget({ store, config: () => readConfig(env), now: () => now,
        readUsage: async () => {
            if (analyticsDown) throw new Error('Authorization: Bearer analytics-private');
            return used;
        },
        revoke: async (config, credential) => {
            if (revokeDown) throw new Error('Authorization: Bearer turn-private');
            revoked.push(credential.username);
        }, ...options });
    budget.onStopRelay = userId => stoppedUsers.push(userId);
    return { budget, store, revoked, stoppedUsers, usage(value) { used = value; },
        clock(value) { now = value; }, advance(ms) { now += ms; },
        analyticsFail(value) { analyticsDown = value; }, revocationFail(value) { revokeDown = value; } };
}

test('le soglie predefinite sono 80/90/100 GB e le configurazioni ambigue bloccano il relay', () => {
    const config = readConfig({ ...env, TURN_TRAFFIC_LIMIT_BYTES: undefined });
    assert.equal(config.limitBytes, 100000000000);
    assert.equal(config.warningBytes, 80000000000);
    assert.equal(config.newCallsBytes, 90000000000);
    assert.throws(() => readConfig({ ...env, TURN_TRAFFIC_BUDGET_ENABLED: 'maybe' }));
    assert.throws(() => readConfig({ ...env, TURN_TRAFFIC_LIMIT_BYTES: '0' }));
    assert.throws(() => readConfig({ ...env, TURN_TRAFFIC_KEY_IDS: 'c'.repeat(32) }));
    assert.throws(() => readConfig({ ...env, CLOUDFLARE_ANALYTICS_API_TOKEN: '' }));
});

test('80% avvisa, 90% nega nuove credenziali e il contatore non diminuisce nello stesso mese', async () => {
    const ctx = context();
    assert.equal((await ctx.budget.refresh()).status, 'ok');
    ctx.usage(80);
    assert.equal((await ctx.budget.refresh(true)).status, 'warning');
    await ctx.budget.authorize();
    ctx.usage(90);
    assert.equal((await ctx.budget.refresh(true)).status, 'new_calls_blocked');
    await assert.rejects(ctx.budget.authorize(), { code: 'TURN_TRAFFIC_NEW_CALLS_BLOCKED' });
    ctx.usage(5);
    assert.equal((await ctx.budget.refresh(true)).usedBytes, 90);
});

test('100% revoca anche le credenziali registrate prima del riavvio', async () => {
    const ctx = context();
    const ticket = await ctx.budget.authorize();
    await ctx.budget.register(servers('temporary-user'), 12, ticket, 3600);
    assert(!JSON.stringify(ctx.store.credentials).includes('never-persist-this'));
    const restarted = context({ store: ctx.store });
    restarted.usage(100);
    const status = await restarted.budget.refresh(true);
    assert.equal(status.status, 'exhausted');
    assert.equal(status.pendingRevocations, 0);
    assert.deepEqual(restarted.revoked, ['temporary-user']);
    assert.deepEqual(restarted.stoppedUsers, [12]);
    assert.equal((await ctx.budget.refresh()).status, 'exhausted');
});

test('revoche fallite restano pendenti e vengono ritentate anche se le statistiche poi falliscono', async () => {
    const ctx = context();
    const ticket = await ctx.budget.authorize();
    await ctx.budget.register(servers('retry-me'), 12, ticket, 3600);
    ctx.usage(100);
    ctx.revocationFail(true);
    assert.equal((await ctx.budget.refresh(true)).pendingRevocations, 1);
    assert.equal((await ctx.budget.refresh()).pendingRevocations, 1);
    ctx.revocationFail(false);
    ctx.analyticsFail(true);
    const status = await ctx.budget.refresh(true);
    assert.equal(status.status, 'exhausted');
    assert.equal(status.pendingRevocations, 0);
    assert.deepEqual(ctx.revoked, ['retry-me']);
    assert(!JSON.stringify(status).includes('private'));
});

test('guasti delle statistiche o del database negano nuove autorizzazioni', async () => {
    const ctx = context();
    await ctx.budget.authorize();
    ctx.analyticsFail(true);
    assert.equal((await ctx.budget.refresh(true)).status, 'unavailable');
    await assert.rejects(ctx.budget.authorize(), { code: 'TURN_TRAFFIC_UNAVAILABLE' });
    ctx.analyticsFail(false);
    ctx.store.read = async () => { throw new Error('db unavailable'); };
    await assert.rejects(ctx.budget.authorize(), { code: 'TURN_TRAFFIC_UNAVAILABLE' });
});

test('il nuovo mese richiede una lettura valida prima di riabilitare il relay', async () => {
    const ctx = context();
    ctx.usage(100);
    await ctx.budget.refresh(true);
    ctx.clock(Date.UTC(2026, 11, 1));
    ctx.analyticsFail(true);
    await assert.rejects(ctx.budget.authorize());
    ctx.analyticsFail(false);
    ctx.usage(0);
    assert.equal((await ctx.budget.refresh(true)).status, 'ok');
    assert.equal((await ctx.budget.refresh()).periodStart, '2026-12-01');
});

test('le credenziali non vengono consegnate se la quota cambia durante la generazione o la scrittura fallisce', async () => {
    const ctx = context();
    const ticket = await ctx.budget.authorize();
    ctx.usage(90);
    await ctx.budget.refresh(true);
    await assert.rejects(ctx.budget.register(servers('race-user'), 12, ticket, 3600));
    assert.deepEqual(ctx.revoked, ['race-user']);
    assert.equal(ctx.store.credentials.length, 0);
    const other = context();
    const otherTicket = await other.budget.authorize();
    other.store.register = async () => { throw new Error('disk full'); };
    await assert.rejects(other.budget.register(servers('db-failed'), 12, otherTicket, 3600));
    assert.deepEqual(other.revoked, ['db-failed']);
});

test('Cloudflare somma solo egress delle chiavi configurate e rifiuta risultati parziali o non validi', async t => {
    const config = readConfig({ ...env, TURN_TRAFFIC_KEY_IDS: keyId + ',' + 'c'.repeat(32) });
    const requests = [];
    const mock = t.mock.method(axios, 'post', async (url, body, options) => {
        requests.push({ url, body, options });
        return { data: { data: { viewer: { accounts: [{ usage: [{ sum: { egressBytes: 45 } }] }] } }, errors: null } };
    });
    const period = monthPeriod(Date.UTC(2026, 10, 19));
    assert.equal(await readCloudflareUsage(config, period), 90);
    assert.equal(requests.length, 2);
    assert(requests.every(req => req.body.query.includes('egressBytes') && !req.body.query.includes('ingressBytes')));
    for (const data of [ { errors: [{ message: 'denied' }] },
        { data: { viewer: { accounts: [] } } },
        { data: { viewer: { accounts: [{ usage: [{ sum: { egressBytes: -1 } }] }] } } } ]) {
        mock.mock.mockImplementation(async () => ({ data }));
        await assert.rejects(readCloudflareUsage(config, period));
    }
    mock.mock.mockImplementation(async () => { throw new Error('Bearer analytics-private'); });
    await assert.rejects(readCloudflareUsage(config, period), error => !String(error).includes('private'));
});

test('la revoca usa il token TURN solo sul provider e non considera un 404 come successo', async t => {
    const config = readConfig(env);
    const mock = t.mock.method(axios, 'post', async (url, body, options) => {
        assert.match(url, /credentials\/temporary-user\/revoke$/);
        assert.equal(options.headers.Authorization, 'Bearer turn-private');
        return { status: 204 };
    });
    await revokeCloudflareCredential(config, { keyId, username: 'temporary-user' });
    mock.mock.mockImplementation(async () => ({ status: 404 }));
    await assert.rejects(revokeCloudflareCredential(config, { keyId, username: 'temporary-user' }));
    await assert.rejects(revokeCloudflareCredential(config, { keyId: 'c'.repeat(32), username: 'temporary-user' }));
});

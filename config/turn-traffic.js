// La quota usa i byte egress di Cloudflare: le statistiche del browser non autorizzano traffico.
const { createHash } = require('node:crypto');
const axios = require('axios');
const { SqlTurnTrafficStore, trafficError } = require('./turn-traffic-store');

function budgetEnabled(env = process.env) {
    const value = String(env.TURN_TRAFFIC_BUDGET_ENABLED ?? 'true').trim().toLowerCase();
    if (!['true', '1', 'false', '0'].includes(value)) throw trafficError('TURN_TRAFFIC_INVALID_CONFIGURATION');
    return value === 'true' || value === '1';
}

function readConfig(env = process.env) {
    const enabled = budgetEnabled(env);
    const limitBytes = Number(env.TURN_TRAFFIC_LIMIT_BYTES || 100000000000);
    const pollSeconds = Number(env.TURN_TRAFFIC_POLL_SECONDS || 60);
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 10 ||
        !Number.isInteger(pollSeconds) || pollSeconds < 15 || pollSeconds > 60) {
        throw trafficError('TURN_TRAFFIC_INVALID_CONFIGURATION');
    }
    const config = { enabled, limitBytes, warningBytes: Math.floor(limitBytes * .8),
        newCallsBytes: Math.floor(limitBytes * .9), pollMs: pollSeconds * 1000,
        maxAgeMs: pollSeconds * 2000 + 5000 };
    if (!enabled) return config;
    const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const analyticsToken = String(env.CLOUDFLARE_ANALYTICS_API_TOKEN || '').trim();
    const keyId = String(env.TURN_KEY_ID || '').trim().toLowerCase();
    const apiToken = String(env.TURN_KEY_API_TOKEN || '').trim();
    const keyIds = [...new Set(String(env.TURN_TRAFFIC_KEY_IDS || keyId).split(',')
        .map(value => value.trim().toLowerCase()).filter(Boolean))].sort();
    if (!/^[a-f0-9]{32}$/i.test(accountId) || !analyticsToken || !apiToken ||
        !/^[a-f0-9]{32}$/.test(keyId) || !keyIds.includes(keyId) || keyIds.length > 16 ||
        keyIds.some(value => !/^[a-f0-9]{32}$/.test(value))) {
        throw trafficError('TURN_TRAFFIC_NOT_CONFIGURED');
    }
    return { ...config, accountId, analyticsToken, keyId, apiToken, keyIds,
        scope: createHash('sha256').update(accountId + ':' + keyIds.join(',')).digest('hex') };
}

function monthPeriod(now) {
    const date = new Date(now);
    const year = date.getUTCFullYear(), month = date.getUTCMonth();
    return { start: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
        end: new Date(Date.UTC(year, month + 1, 1)).toISOString(), today: date.toISOString().slice(0, 10) };
}

async function readCloudflareUsage(config, period) {
    // Una sola somma per chiave e periodo evita di troncare serie temporali o elenchi di utenti.
    const totals = await Promise.all(config.keyIds.map(async keyId => {
        const query = `{ viewer { accounts(filter: {accountTag: "${config.accountId}"}) {
            usage: callsTurnUsageAdaptiveGroups(limit: 1,
                filter: {keyId: "${keyId}",date_geq: "${period.start}",date_leq: "${period.today}"}) {
                sum { egressBytes }
            }
        } } }`;
        let data;
        try {
            ({ data } = await axios.post('https://api.cloudflare.com/client/v4/graphql', { query }, {
                headers: { Authorization: 'Bearer ' + config.analyticsToken }, timeout: 5000, maxRedirects: 0
            }));
        } catch { throw trafficError('TURN_TRAFFIC_ANALYTICS_UNAVAILABLE'); }
        const accounts = data?.data?.viewer?.accounts;
        if ((data?.errors && (!Array.isArray(data.errors) || data.errors.length)) ||
            !Array.isArray(accounts) || accounts.length !== 1 || !Array.isArray(accounts[0].usage) ||
            accounts[0].usage.length > 1) throw trafficError('TURN_TRAFFIC_INVALID_ANALYTICS');
        if (!accounts[0].usage.length) return 0;
        const value = accounts[0].usage[0]?.sum?.egressBytes;
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
            throw trafficError('TURN_TRAFFIC_INVALID_ANALYTICS');
        }
        return value;
    }));
    const total = totals.reduce((sum, value) => sum + value, 0);
    if (!Number.isSafeInteger(total)) throw trafficError('TURN_TRAFFIC_INVALID_ANALYTICS');
    return total;
}

async function revokeCloudflareCredential(config, credential) {
    // Non si considera riuscita una revoca ambigua; rimane nel registro e viene ritentata.
    if (credential.keyId !== config.keyId) throw trafficError('TURN_TRAFFIC_OLD_KEY');
    try {
        const response = await axios.post('https://rtc.live.cloudflare.com/v1/turn/keys/' + credential.keyId +
            '/credentials/' + encodeURIComponent(credential.username) + '/revoke', null, {
            headers: { Authorization: 'Bearer ' + config.apiToken }, timeout: 3500, maxRedirects: 0
        });
        if (response.status !== 204) throw new Error();
    } catch { throw trafficError('TURN_TRAFFIC_REVOCATION_FAILED'); }
}

class TurnTrafficBudget {
    constructor({ store = new SqlTurnTrafficStore(), config = readConfig, readUsage = readCloudflareUsage,
        revoke = revokeCloudflareCredential, now = Date.now } = {}) {
        Object.assign(this, { store, config, readUsage, revoke, now });
        this.pending = null;
        this.onStatus = () => {};
        this.onStopRelay = () => {};
    }

    describe(config, period, usage, errorCode = null, pendingRevocations = 0) {
        const usedBytes = usage?.usedBytes ?? null;
        const fresh = usage?.checkedAt != null && this.now() - usage.checkedAt <= config.maxAgeMs &&
            usage.checkedAt <= this.now() + 5000 && !usage.failed;
        const status = !config.enabled ? 'disabled' : usedBytes >= config.limitBytes ? 'exhausted' :
            !fresh || errorCode ? 'unavailable' : usedBytes >= config.newCallsBytes ? 'new_calls_blocked' :
                usedBytes >= config.warningBytes ? 'warning' : 'ok';
        return { enabled: config.enabled, status, usedBytes, limitBytes: config.limitBytes,
            warningBytes: config.warningBytes, newCallsBytes: config.newCallsBytes,
            periodStart: period.start, resetsAt: period.end,
            checkedAt: usage?.checkedAt != null ? new Date(usage.checkedAt).toISOString() : null,
            newRelayAllowed: status === 'ok' || status === 'warning' || status === 'disabled',
            errorCode, pendingRevocations };
    }

    async refresh(force = false) {
        if (this.pending) return this.pending;
        this.pending = this.runRefresh(force).finally(() => { this.pending = null; });
        return this.pending;
    }

    async runRefresh(force) {
        const period = monthPeriod(this.now());
        let config, usage, errorCode = null, pendingRevocations = 0, polled = false;
        try {
            config = this.config();
            if (!config.enabled) return this.describe(config, period, null);
            usage = await this.store.read(config, period);
            const stale = !usage || usage.failed || usage.checkedAt === null ||
                this.now() - usage.checkedAt >= config.pollMs || usage.checkedAt > this.now() + 5000;
            if (force || stale) {
                const bytes = await this.readUsage(config, period);
                usage = await this.store.saveUsage(config, period, bytes, this.now());
                polled = true;
            }
        } catch (error) {
            errorCode = /^TURN_TRAFFIC_[A-Z_]+$/.test(error.code || '') ? error.code : 'TURN_TRAFFIC_UNAVAILABLE';
            if (config?.enabled) {
                await this.store.markFailed(config, period).catch(() => {});
                if (usage) usage = { ...usage, failed: true };
            }
            config ||= { enabled: true, limitBytes: 100000000000, warningBytes: 80000000000,
                newCallsBytes: 90000000000, maxAgeMs: 0 };
        }
        // Un guasto delle statistiche non annulla una soglia già raggiunta né interrompe i tentativi di revoca.
        if (config.enabled && usage?.usedBytes >= config.limitBytes) {
            try {
                const credentials = await this.store.active(config, this.now());
                pendingRevocations = credentials.length;
                if (force || polled || errorCode) {
                    for (const userId of new Set(credentials.map(credential => Number(credential.userId)))) {
                        this.onStopRelay(userId);
                    }
                    // Batch limitati evitano richieste seriali lente o migliaia di richieste simultanee.
                    for (let index = 0; index < credentials.length; index += 8) {
                        await Promise.all(credentials.slice(index, index + 8).map(async credential => {
                            try {
                                await this.revoke(config, credential);
                                await this.store.markRevoked(config, credential, this.now());
                                pendingRevocations--;
                            } catch { /* La voce rimane persistita per il prossimo tentativo. */ }
                        }));
                    }
                }
            } catch { errorCode ||= 'TURN_TRAFFIC_UNAVAILABLE'; }
        }
        if (config.enabled && polled) {
            await this.store.cleanExpired(config, this.now()).catch(() => {});
        }
        const result = this.describe(config, period, usage, errorCode, pendingRevocations);
        this.onStatus(result);
        return result;
    }

    async authorize() {
        const status = await this.refresh();
        if (!status.newRelayAllowed) {
            throw trafficError(status.status === 'exhausted' ? 'TURN_TRAFFIC_EXHAUSTED' :
                status.status === 'new_calls_blocked' ? 'TURN_TRAFFIC_NEW_CALLS_BLOCKED' :
                    'TURN_TRAFFIC_UNAVAILABLE');
        }
        return { config: this.config(), period: monthPeriod(this.now()) };
    }

    async register(servers, userId, ticket, ttl) {
        const usernames = [...new Set(servers.filter(server => server.urls.some(url => /^turns?:/i.test(url)))
            .map(server => server.username))];
        if (!usernames.length || usernames.some(value => typeof value !== 'string' || !/^[!-~]{1,256}$/.test(value)) ||
            !Number.isSafeInteger(Number(userId)) || Number(userId) < 1) throw trafficError();
        try {
            // Ricontrolla la quota sotto lock anche se il provider ha risposto dopo il cambio del mese o della soglia.
            const current = await this.authorize();
            await this.store.register(current.config, current.period, Number(userId), usernames,
                this.now() + ttl * 1000, this.now());
        } catch (error) {
            await Promise.allSettled(usernames.map(username => this.revoke(ticket.config,
                { keyId: ticket.config.keyId, username })));
            throw trafficError(/^TURN_TRAFFIC_/.test(error.code || '') ? error.code : 'TURN_TRAFFIC_UNAVAILABLE');
        }
    }

    start({ onStatus, onStopRelay } = {}) {
        if (onStatus) this.onStatus = onStatus;
        if (onStopRelay) this.onStopRelay = onStopRelay;
        let stopped = false;
        const tick = async () => {
            if (stopped) return;
            await this.refresh(true);
            let delay = 60000;
            try { delay = this.config().pollMs; } catch { /* Ritenta la configurazione senza interrompere il sito. */ }
            if (!stopped) this.timer = setTimeout(tick, delay);
            this.timer?.unref();
        };
        tick();
        return () => { stopped = true; clearTimeout(this.timer); };
    }
}

const turnTrafficBudget = new TurnTrafficBudget();
module.exports = { TurnTrafficBudget, turnTrafficBudget, budgetEnabled, readConfig, monthPeriod,
    readCloudflareUsage, revokeCloudflareCredential };

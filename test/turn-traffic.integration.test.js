// Usa soltanto un database temporaneo locale, con gli stessi parametri MySQL della CI.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const { SqlTurnTrafficStore, SCHEMA } = require('../config/turn-traffic-store');
const { TurnTrafficBudget, readConfig, monthPeriod } = require('../config/turn-traffic');

test('quota TURN SQL: migrazione, lock, rollback, riavvio e cambio mese', {
    skip: !process.env.LGS_TEST_MYSQL_PORT, timeout: 45000
}, async t => {
    const database = 'letsgosport_turn_' + randomBytes(6).toString('hex');
    const rootConfig = { host: '127.0.0.1', port: Number(process.env.LGS_TEST_MYSQL_PORT),
        user: process.env.LGS_TEST_MYSQL_USER || 'root', password: process.env.LGS_TEST_MYSQL_PASSWORD || '' };
    const root = await mysql.createConnection(rootConfig);
    let pool;
    t.after(async () => {
        await pool?.end();
        await root.query('DROP DATABASE IF EXISTS ' + database);
        await root.end();
    });
    await root.query('CREATE DATABASE ' + database);
    pool = mysql.createPool({ ...rootConfig, database, connectionLimit: 4 });
    const migration = fs.readFileSync(path.join(__dirname, '../database/migrations/005_turn_traffic_budget.sql'), 'utf8')
        .replace(/^--.*$/gm, '').split(';').map(sql => sql.trim()).filter(Boolean);
    await pool.query('CREATE TABLE schema_migrations (name VARCHAR(150) NOT NULL UNIQUE)');
    assert.equal(migration.length, SCHEMA.length + 1);
    for (const statement of migration) await pool.query(statement);
    // Applicare nuovamente la migrazione non cancella consumi o credenziali.
    for (const statement of migration) await pool.query(statement);
    const [versions] = await pool.query('SELECT name FROM schema_migrations');
    assert.deepEqual(versions, [{ name: '005_turn_traffic_budget' }]);
    const config = readConfig({ CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), TURN_KEY_ID: 'b'.repeat(32),
        TURN_KEY_API_TOKEN: 'test-turn-token', CLOUDFLARE_ANALYTICS_API_TOKEN: 'test-analytics-token',
        TURN_TRAFFIC_LIMIT_BYTES: '100' });
    let now = Date.UTC(2026, 10, 19, 12), usage = 79;
    const store = new SqlTurnTrafficStore(() => pool);
    const makeBudget = () => new TurnTrafficBudget({ store: new SqlTurnTrafficStore(() => pool),
        config: () => config, now: () => now, readUsage: async () => usage, revoke: async () => {} });
    const budget = makeBudget();
    await budget.refresh(true);
    const period = monthPeriod(now);
    await store.register(config, period, 1, ['existing'], now + 3600000, now);

    // Un inserimento parziale seguito da errore non deve lasciare credenziali senza controllo.
    await assert.rejects(store.register(config, period, 1, ['rollback-me', 'existing'], now + 3600000, now));
    const [afterRollback] = await pool.query("SELECT username FROM turn_issued_credentials WHERE username='rollback-me'");
    assert.equal(afterRollback.length, 0);

    // Il controllo sotto lock vede il limite anche se l’autorizzazione iniziale era precedente.
    await store.saveUsage(config, period, 90, now);
    await assert.rejects(store.register(config, period, 2, ['too-late'], now + 3600000, now));
    await Promise.all([store.saveUsage(config, period, 91, now), store.saveUsage(config, period, 80, now)]);
    assert.equal((await store.read(config, period)).usedBytes, 91);
    assert.equal((await makeBudget().refresh()).status, 'new_calls_blocked');

    usage = 100;
    const restarted = makeBudget();
    assert.equal((await restarted.refresh(true)).status, 'exhausted');
    assert.equal((await store.active(config, now)).length, 0);
    const [rows] = await pool.query("SELECT revoked_at FROM turn_issued_credentials WHERE username='existing'");
    assert(rows[0].revoked_at);

    now = Date.UTC(2026, 11, 1);
    usage = 0;
    assert.equal((await makeBudget().refresh(true)).status, 'ok');
    assert.equal((await store.read(config, monthPeriod(Date.UTC(2026, 10, 19)))).usedBytes, 100);
});

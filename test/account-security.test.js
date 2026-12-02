const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadUtility(name, dependencies) {
    const context = { module: { exports: {} }, require: id => {
        if (!(id in dependencies)) throw new Error('Unexpected dependency: ' + id);
        return dependencies[id];
    }, Date, Set, Number, Boolean, Error, JSON };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../utils/' + name), 'utf8'), context);
    return context.module.exports;
}

function sessions() {
    return loadUtility('session-access.js', {
        'node:crypto': require('node:crypto'),
        '../config/db': {}, './socket-security': { parsePositiveSafeId: value => value }
    });
}

test('live sockets reject missing, expired, wrong-user and changed-role sessions', async () => {
    const { isSocketSessionCurrent } = sessions();
    const user = { id: 7, ruolo: 'COACH' };
    for (const data of [null, { utenteLoggato: { id: 8, ruolo: 'COACH' } },
        { utenteLoggato: user, cookie: { expires: '2000-01-01' } },
        { utenteLoggato: { id: 7, ruolo: 'PARTNER' } }]) {
        assert.equal(await isSocketSessionCurrent({ get: (id, cb) => cb(null, data) }, 'sid', user, async () => true), false);
    }
    const store = { get: (id, cb) => cb(null, { utenteLoggato: user }) };
    assert.equal(await isSocketSessionCurrent(store, 'sid', user, async () => false), false);
    assert.equal(await isSocketSessionCurrent(store, 'sid', user, async () => true), true);
    await assert.rejects(isSocketSessionCurrent({ get: (id, cb) => cb(new Error('offline')) }, 'sid', user));
});

test('session writes cannot resurrect deleted accounts, previous roles or logged-out sessions', async () => {
    const { guardSessionWrites } = sessions();
    let role = 'PARTNER', writes = 0, commits = 0, releases = 0, revoked = 0;
    const connection = {
        async beginTransaction() {}, async rollback() {},
        async execute(sql) {
            if (sql.startsWith('SELECT ruolo')) return [[role ? { ruolo: role } : undefined]];
            if (sql.startsWith('SELECT revoked')) return [[{ revoked }]];
            if (sql.startsWith('INSERT INTO sessions')) writes++;
            return [{}];
        }, async commit() { commits++; }, release() { releases++; }
    };
    const store = { destroy(id, cb) { cb(null); }, set() { throw new Error('Must use guarded writer'); } };
    guardSessionWrites(store, { promise: () => ({ getConnection: async () => connection,
        execute: async () => { revoked = 1; } }) });
    const save = () => new Promise((resolve, reject) => store.set('sid', {
        utenteLoggato: { id: 7, ruolo: 'COACH' }
    }, error => error ? reject(error) : resolve()));
    await save();
    role = null; await save();
    assert.equal(writes, 0);
    role = 'COACH'; await save();
    assert.equal(writes, 1);
    await new Promise((resolve, reject) => store.destroy('sid', error => error ? reject(error) : resolve()));
    await save();
    assert.equal(writes, 1);
    assert.equal(commits, 4);
    assert.equal(releases, 4);
});

test('account deletion requires password and rolls back on database errors', async () => {
    let commits = 0, rollbacks = 0, filesDeleted = 0, user = { ruolo: 'PARTNER', password: 'hash' };
    const connection = {
        async beginTransaction() {}, release() {},
        async commit() { commits++; }, async rollback() { rollbacks++; },
        async execute(sql) {
            if (sql.startsWith('SELECT ruolo')) return [[user]];
            if (sql.startsWith('SELECT')) return [[]];
            if (sql.startsWith('DELETE FROM users')) throw new Error('synthetic database failure');
            return [{}];
        }
    };
    const { eraseAccount } = loadUtility('account-deletion.js', {
        './session-access': { deleteUserSessions: async () => {} },
        '../config/media-storage': { removeMedia: async () => { filesDeleted++; } },
        '../config/turn-traffic': { revokeCloudflareCredential: async () => {} }
    });
    const db = { promise: () => ({ getConnection: async () => connection }) };
    await assert.rejects(eraseAccount(db, 7, async () => false), error => error.status === 403);
    user = { ruolo: 'ADMIN' };
    await assert.rejects(eraseAccount(db, 7, async () => true), error => error.status === 403);
    user = { ruolo: 'PARTNER', password: 'hash' };
    await assert.rejects(eraseAccount(db, 7, async () => true), /synthetic database failure/);
    assert.equal(commits, 0);
    assert.equal(rollbacks, 3);
    assert.equal(filesDeleted, 0);
});

test('file deletion failure retains a durable job; shared files remain protected', async () => {
    const queue = new Set(['pending.png', 'shared.png']);
    let offline = true;
    const db = { promise: () => ({
        async query(sql) {
            if (sql.includes('COUNT')) return [[{ count: queue.size }]];
            return [[...queue].map(filename => ({ filename }))];
        },
        async execute(sql, params) {
            if (sql.startsWith('SELECT')) return [[{ present: params[0] === 'shared.png' }]];
            if (sql.startsWith('DELETE FROM media_deletion_queue')) queue.delete(params[0]);
            return [{}];
        }
    }) };
    const { drainMediaDeletionQueue } = loadUtility('account-deletion.js', {
        './session-access': {}, '../config/turn-traffic': {},
        '../config/media-storage': { removeMedia: async () => { if (offline) throw new Error('offline'); } }
    });
    assert.equal(await drainMediaDeletionQueue(db), 2);
    offline = false;
    assert.equal(await drainMediaDeletionQueue(db), 1);
    assert.equal(queue.has('pending.png'), false);
    assert.equal(queue.has('shared.png'), true);
});

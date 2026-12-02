const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');

test('account erasure is transactional and removes private received messages, sessions and physical files with durable retries', {
    skip: !process.env.LGS_TEST_MYSQL_PORT && !process.env.LGS_TEST_MYSQL_PIPE, timeout: 45000
}, async t => {
    const database = 'lgs_erasure_' + randomBytes(6).toString('hex');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lgs-erasure-'));
    const connection = await mysql.createConnection({
        ...(process.env.LGS_TEST_MYSQL_PIPE ? { socketPath: process.env.LGS_TEST_MYSQL_PIPE }
            : { host: '127.0.0.1', port: Number(process.env.LGS_TEST_MYSQL_PORT) }),
        user: process.env.LGS_TEST_MYSQL_USER || 'root', password: process.env.LGS_TEST_MYSQL_PASSWORD || '',
        multipleStatements: true
    });
    let pool;
    t.after(async () => {
        await pool?.end();
        await connection.query('DROP DATABASE IF EXISTS ' + database);
        await connection.end();
        await fs.rm(directory, { recursive: true, force: true });
    });
    const schema = await fs.readFile(path.join(__dirname, '../database/consegna_universitaria.sql'), 'utf8');
    await connection.query(schema.replaceAll('`letsgosport`', '`' + database + '`'));
    pool = mysql.createPool({
        ...(process.env.LGS_TEST_MYSQL_PIPE ? { socketPath: process.env.LGS_TEST_MYSQL_PIPE }
            : { host: '127.0.0.1', port: Number(process.env.LGS_TEST_MYSQL_PORT) }),
        user: process.env.LGS_TEST_MYSQL_USER || 'root', password: process.env.LGS_TEST_MYSQL_PASSWORD || '', database
    });
    process.env.MEDIA_DIR = directory;
    process.env.MEDIA_S3_BUCKET = '';
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_NAME = database;
    process.env.DB_USER = 'root';
    // Storage failure is deliberate; no provider is contacted.
    const media = require('../config/media-storage');
    const remove = media.removeMedia;
    let unavailable = true;
    t.mock.method(media, 'removeMedia', async filename => {
        if (unavailable) throw new Error('synthetic storage outage');
        return remove(filename);
    });
    const { privacySchema, eraseAccount, drainMediaDeletionQueue } = require('../utils/account-deletion');
    const db = { promise: () => pool };
    await privacySchema(db);
    await privacySchema(db);
    await pool.query(`INSERT INTO users (id,email,password,ruolo,nome,cognome,propic) VALUES
        (101,'coach@example.test','hash','COACH','Coach','Test','1700000000000_0123456789abcdef_profile.png'),
        (102,'peer@example.test','hash','PARTNER','Peer','Test','default_user.png')`);
    const names = ['1700000000000_0123456789abcdef_profile.png', '1700000000000_0123456789abcdef_received.pdf',
        '1700000000000_0123456789abcdef_pending.png'];
    for (const name of names) await fs.writeFile(path.join(directory, name), 'synthetic file');
    await pool.query("INSERT INTO corsi (id,nome,giorno,orario_inizio,durata,coach_id) VALUES (101,'Test','Lunedi','10:00',60,101)");
    await pool.query('INSERT INTO enrollments_corsi (user_id,corso_id) VALUES (101,101),(102,101)');
    await pool.query("INSERT INTO messages (user_id,room,contenuto,file_url) VALUES (102,'private_101_102','received',?), (101,'general','own',NULL),(102,'general','keep',NULL)", [names[1]]);
    await pool.query('INSERT INTO private_conversations VALUES (101,102)');
    await pool.query('INSERT INTO user_media_uploads VALUES (101,?),(102,?)', [names[2], names[1]]);
    await pool.query('INSERT INTO sessions VALUES (?, ?, ?)', ['synthetic-session', 4102444800, JSON.stringify({ utenteLoggato: { id: 101 } })]);
    await assert.rejects(eraseAccount(db, 101, async () => false), { status: 403 });
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM users WHERE id=101'))[0][0].n, 1);
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM media_deletion_queue'))[0][0].n, 0);
    await assert.rejects(eraseAccount(db, 1, async () => true), { status: 403 });
    await eraseAccount(db, 101, async () => true);
    for (const table of ['users', 'sessions', 'private_conversations', 'user_media_uploads']) {
        const condition = table === 'users' ? ' WHERE id=101' : table === 'sessions' ? '' : '';
        assert.equal((await pool.query('SELECT COUNT(*) AS n FROM ' + table + condition))[0][0].n, 0);
    }
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM messages'))[0][0].n, 1);
    assert.equal((await pool.query('SELECT coach_id FROM corsi WHERE id=101'))[0][0].coach_id, null);
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM enrollments_corsi'))[0][0].n, 1);
    assert.equal(await drainMediaDeletionQueue(db), 3);
    unavailable = false;
    assert.equal(await drainMediaDeletionQueue(db), 0);
    for (const name of names) await assert.rejects(fs.access(path.join(directory, name)), { code: 'ENOENT' });
    await assert.rejects(eraseAccount(db, 101, async () => true), { status: 403 });
});

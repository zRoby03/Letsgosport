const { deleteUserSessions } = require('./session-access');
const { removeMedia } = require('../config/media-storage');
const { revokeCloudflareCredential } = require('../config/turn-traffic');

const PRIVACY_TABLES = [
    `CREATE TABLE IF NOT EXISTS user_media_uploads (
        user_id INT NOT NULL, filename VARCHAR(255) NOT NULL,
        PRIMARY KEY (user_id, filename)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS media_deletion_queue (
        filename VARCHAR(255) NOT NULL PRIMARY KEY,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS session_write_guards (
        session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
        revoked TINYINT NOT NULL DEFAULT 0, expires BIGINT UNSIGNED NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
];

async function privacySchema(db) {
    // Existing tables work with an account that cannot CREATE.
    for (const [index, table] of ['user_media_uploads', 'media_deletion_queue', 'session_write_guards'].entries()) {
        try { await db.promise().query(`SELECT * FROM ${table} LIMIT 0`); }
        catch (error) {
            if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
            await db.promise().query(PRIVACY_TABLES[index]);
        }
    }
}

function deletableFile(value) {
    return typeof value === 'string' && /^[\w.-]+$/.test(value)
        && !['default_user.png', 'default_corso.png', 'default_gara.png'].includes(value);
}

async function drainMediaDeletionQueue(db) {
    await db.promise().execute('DELETE FROM session_write_guards WHERE expires < ?', [Math.floor(Date.now() / 1000)]);
    const [jobs] = await db.promise().query('SELECT filename FROM media_deletion_queue ORDER BY created_at LIMIT 100');
    for (const { filename } of jobs) {
        if (!deletableFile(filename)) continue;
        try {
            const [[refs]] = await db.promise().execute(`SELECT
                EXISTS(SELECT 1 FROM users WHERE propic = ? OR certificato_url = ?)
                OR EXISTS(SELECT 1 FROM messages WHERE file_url = ?)
                OR EXISTS(SELECT 1 FROM corsi WHERE propic = ?)
                OR EXISTS(SELECT 1 FROM gare WHERE propic = ?)
                OR EXISTS(SELECT 1 FROM user_media_uploads WHERE filename = ?) AS present`,
            Array(6).fill(filename));
            if (refs.present) continue;
            await removeMedia(filename);
            try {
                await db.promise().execute('DELETE FROM media_upload_reservations WHERE object_key = ?', ['uploads/' + filename]);
            } catch (error) { if (error.code !== 'ER_NO_SUCH_TABLE') throw error; }
            await db.promise().execute('DELETE FROM media_deletion_queue WHERE filename = ?', [filename]);
        } catch { /* Keep the durable job for the next retry; do not log personal filenames. */ }
    }
    const [[pending]] = await db.promise().query('SELECT COUNT(*) AS count FROM media_deletion_queue');
    return Number(pending.count);
}

async function eraseAccount(db, userId, verifyPassword, { administrative = false } = {}) {
    if (!Number.isSafeInteger(userId) || userId < 1) throw Object.assign(new Error('Account non valido.'), { status: 400 });
    const connection = await db.promise().getConnection();
    try {
        await connection.beginTransaction();
        const [[user]] = await connection.execute('SELECT ruolo, password, propic, certificato_url FROM users WHERE id = ? FOR UPDATE', [userId]);
        if (!user || (!administrative && !['COACH', 'PARTNER'].includes(user.ruolo))) {
            throw Object.assign(new Error('Eliminazione non consentita.'), { status: 403 });
        }
        if (!await verifyPassword(user.password)) {
            throw Object.assign(new Error('Password non corretta.'), { status: 403 });
        }
        // Include messages received in private conversations: their room identifies this account.
        const privatePattern = `^private_(${userId}_[0-9]+|[0-9]+_${userId})$`;
        const [attachments] = await connection.execute(
            'SELECT file_url AS filename FROM messages WHERE user_id = ? OR room REGEXP ?', [userId, privatePattern]);
        const [uploads] = await connection.execute('SELECT filename FROM user_media_uploads WHERE user_id = ?', [userId]);
        const filenames = new Set([user.propic, user.certificato_url,
            ...attachments.map(row => row.filename), ...uploads.map(row => row.filename)].filter(deletableFile));
        for (const filename of filenames) {
            await connection.execute('INSERT IGNORE INTO media_deletion_queue (filename) VALUES (?)', [filename]);
            await connection.execute('DELETE FROM user_media_uploads WHERE filename = ?', [filename]);
        }
        // Revoke tracked provider credentials before removing the only reference used for retries.
        let credentials = [];
        try {
            [credentials] = await connection.execute(
                'SELECT account_id, key_id, username FROM turn_issued_credentials WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)', [userId]);
        } catch (error) { if (error.code !== 'ER_NO_SUCH_TABLE') throw error; }
        for (const credential of credentials) {
            await revokeCloudflareCredential({ keyId: process.env.TURN_KEY_ID,
                apiToken: process.env.TURN_KEY_API_TOKEN }, { keyId: credential.key_id, username: credential.username });
        }
        try { await connection.execute('DELETE FROM turn_issued_credentials WHERE user_id = ?', [userId]); }
        catch (error) { if (error.code !== 'ER_NO_SUCH_TABLE') throw error; }
        await deleteUserSessions(connection, userId);
        await connection.execute('UPDATE corsi SET coach_id = NULL WHERE coach_id = ?', [userId]);
        await connection.execute('DELETE FROM messages WHERE user_id = ? OR room REGEXP ?', [userId, privatePattern]);
        await connection.execute('DELETE FROM private_conversations WHERE first_user_id = ? OR second_user_id = ?', [userId, userId]);
        await connection.execute('DELETE FROM enrollments_corsi WHERE user_id = ?', [userId]);
        await connection.execute('DELETE FROM enrollments_gare WHERE user_id = ?', [userId]);
        await connection.execute('DELETE FROM user_media_uploads WHERE user_id = ?', [userId]);
        await connection.execute('DELETE FROM users WHERE id = ?', [userId]);
        await connection.commit();
        return { files: filenames.size };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

module.exports = { privacySchema, drainMediaDeletionQueue, eraseAccount, deletableFile };

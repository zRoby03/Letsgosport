// Mantiene su MySQL/TiDB consumi mensili e credenziali revocabili, senza salvare password TURN.
const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS turn_traffic_usage (
        scope_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        period_start DATE NOT NULL,
        used_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
        checked_at DATETIME(3) NULL,
        check_failed TINYINT NOT NULL DEFAULT 1,
        PRIMARY KEY (scope_key, period_start)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS turn_issued_credentials (
        account_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        key_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        username VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        revoked_at DATETIME(3) NULL,
        PRIMARY KEY (account_id, key_id, username),
        KEY active_credentials (account_id, revoked_at, expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
];

function trafficError(code = 'TURN_TRAFFIC_UNAVAILABLE') {
    return Object.assign(new Error('Controllo traffico chiamate non disponibile.'), { code, status: 503 });
}

// La forma UTC esplicita evita conversioni dipendenti dal fuso orario del database o di mysql2.
const sqlTime = timestamp => new Date(timestamp).toISOString().slice(0, 23).replace('T', ' ');

function decodeUsage(row) {
    if (!row) return null;
    const usedBytes = Number(row.used_bytes);
    const checkedAt = row.checked_at_utc ? Date.parse(row.checked_at_utc + 'Z') : null;
    if (!Number.isSafeInteger(usedBytes) || usedBytes < 0 || (checkedAt !== null && !Number.isFinite(checkedAt))) {
        throw trafficError();
    }
    return { usedBytes, checkedAt, failed: Boolean(row.check_failed) };
}

class SqlTurnTrafficStore {
    constructor(getPool = () => require('./db').promise()) {
        this.getPool = getPool;
        this.ready = null;
    }

    async pool() {
        const pool = this.getPool();
        if (!this.ready) this.ready = (async () => {
            try {
                // Una migrazione applicata dall’amministratore permette di usare un utente senza CREATE.
                await pool.query('SELECT scope_key,period_start,used_bytes,checked_at,check_failed FROM turn_traffic_usage LIMIT 0');
                await pool.query('SELECT account_id,key_id,username,user_id,expires_at,revoked_at FROM turn_issued_credentials LIMIT 0');
            } catch (error) {
                if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
                for (const statement of SCHEMA) await pool.query(statement);
            }
        })().catch(error => { this.ready = null; throw error; });
        await this.ready;
        return pool;
    }

    async read(config, period) {
        const pool = await this.pool();
        const [rows] = await pool.execute(`SELECT used_bytes, check_failed,
            DATE_FORMAT(checked_at, '%Y-%m-%dT%H:%i:%s.%f') AS checked_at_utc
            FROM turn_traffic_usage WHERE scope_key=? AND period_start=?`, [config.scope, period.start]);
        return decodeUsage(rows[0]);
    }

    async saveUsage(config, period, usedBytes, now) {
        const pool = await this.pool();
        // Il contatore non diminuisce nello stesso mese, anche in caso di dati ritardati o più istanze.
        await pool.execute(`INSERT INTO turn_traffic_usage
            (scope_key,period_start,used_bytes,checked_at,check_failed) VALUES (?,?,?,?,0)
            ON DUPLICATE KEY UPDATE used_bytes=GREATEST(used_bytes,VALUES(used_bytes)),
            checked_at=VALUES(checked_at),check_failed=0`, [config.scope, period.start, usedBytes, sqlTime(now)]);
        return this.read(config, period);
    }

    async markFailed(config, period) {
        const pool = await this.pool();
        await pool.execute(`INSERT INTO turn_traffic_usage (scope_key,period_start,check_failed) VALUES (?,?,1)
            ON DUPLICATE KEY UPDATE check_failed=1`, [config.scope, period.start]);
    }

    async register(config, period, userId, usernames, expiresAt, now) {
        const pool = await this.pool();
        const connection = await pool.getConnection();
        try {
            await connection.query('BEGIN /*T! PESSIMISTIC */');
            const [rows] = await connection.execute(`SELECT used_bytes, check_failed,
                DATE_FORMAT(checked_at, '%Y-%m-%dT%H:%i:%s.%f') AS checked_at_utc
                FROM turn_traffic_usage WHERE scope_key=? AND period_start=? FOR UPDATE`, [config.scope, period.start]);
            const usage = decodeUsage(rows[0]);
            if (!usage || usage.failed || usage.checkedAt === null ||
                now - usage.checkedAt > config.maxAgeMs || usage.checkedAt > now + 5000) throw trafficError();
            if (usage.usedBytes >= config.newCallsBytes) throw trafficError('TURN_TRAFFIC_NEW_CALLS_BLOCKED');
            for (const username of usernames) {
                await connection.execute(`INSERT INTO turn_issued_credentials
                    (account_id,key_id,username,user_id,expires_at) VALUES (?,?,?,?,?)`,
                [config.accountId, config.keyId, username, userId, sqlTime(expiresAt)]);
            }
            await connection.commit();
        } catch (error) {
            await connection.rollback().catch(() => {});
            throw error;
        } finally {
            connection.release();
        }
    }

    async active(config, now) {
        const pool = await this.pool();
        const [rows] = await pool.execute(`SELECT key_id AS keyId, username, user_id AS userId
            FROM turn_issued_credentials WHERE account_id=? AND revoked_at IS NULL AND expires_at>?`,
        [config.accountId, sqlTime(now)]);
        return rows;
    }

    async markRevoked(config, credential, now) {
        const pool = await this.pool();
        await pool.execute(`UPDATE turn_issued_credentials SET revoked_at=?
            WHERE account_id=? AND key_id=? AND username=?`,
        [sqlTime(now), config.accountId, credential.keyId, credential.username]);
    }

    async cleanExpired(config, now) {
        const pool = await this.pool();
        await pool.execute('DELETE FROM turn_issued_credentials WHERE account_id=? AND expires_at<=?',
            [config.accountId, sqlTime(now)]);
    }
}

module.exports = { SqlTurnTrafficStore, SCHEMA, trafficError };

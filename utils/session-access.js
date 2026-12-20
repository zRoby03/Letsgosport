// Verifica il ruolo attuale nel database e permette di invalidare le sessioni dopo modifiche amministrative.
// Una Promise rappresenta un risultato futuro; le callback ricevono gli esiti e async/await ne rendono sequenziale
// la gestione.
// db: Importa il modulo locale. Configura il pool MySQL/TiDB condiviso: le connessioni vengono riutilizzate invece
// di aprirne una per richiesta.
const db = require('../config/db');
const { createHash } = require('node:crypto');
// parsePositiveSafeId: Converte un valore in intero positivo rappresentabile senza perdita di precisione oppure
// restituisce null.
const { parsePositiveSafeId } = require('./socket-security');

// hasCurrentRole: Confronta il ruolo nella sessione con quello attuale nel database; restituisce true solo se
// coincidono.
// Riceve: user (dati dell’utente).
// È async: restituisce una Promise; await sospende questa funzione fino al completamento dell’operazione attesa.
// La Promise restituisce l’esito booleano del confronto col database.
async function hasCurrentRole(user) {
    // id: Valore convertito o normalizzato prima del suo utilizzo.
    const id = parsePositiveSafeId(user?.id);
    // Gestisce questo caso di ingresso o di stato con l’esito anticipato indicato nel ramo.
    if (!id || !['ADMIN', 'COACH', 'PARTNER'].includes(user.ruolo)) return false;
    // rows: Righe restituite dalla query o dal caricamento corrente.
    // Legge i dati necessari dal database; i segnaposto ? ricevono i valori separati dai parametri.
    const [rows] = await db.promise().execute('SELECT ruolo FROM users WHERE id = ?', [id]);
    return rows[0]?.ruolo === user.ruolo;
}

// deleteUserSessions: Elimina dal database le sessioni appartenenti all’utente indicato.
// Riceve: connection (connessione usata nell’operazione); userId (id dell’utente).
// È async: restituisce una Promise; await sospende questa funzione fino al completamento dell’operazione attesa.
async function deleteUserSessions(connection, userId) {
    await connection.execute(`INSERT INTO session_write_guards (session_hash, revoked, expires)
        SELECT SHA2(session_id, 256), 1, expires FROM sessions
        WHERE JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(data), data, '{}'), '$.utenteLoggato.id')) = ?
        ON DUPLICATE KEY UPDATE revoked = 1, expires = GREATEST(session_write_guards.expires, VALUES(expires))`, [String(userId)]);
    // Elimina i record individuati dalle condizioni della query; i segnaposto ? ricevono i valori separati dai
    // parametri.
    await connection.execute(
        "DELETE FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(data), data, '{}'), '$.utenteLoggato.id')) = ?",
        [String(userId)]
    );
}

// Espone i metodi e i valori che gli altri moduli possono importare tramite require.
function guardSessionWrites(store, database = db) {
    const originalSet = store.set.bind(store);
    const originalDestroy = store.destroy.bind(store);
    const hashSession = value => createHash('sha256').update(value).digest('hex');
    store.destroy = (sessionId, callback = () => {}) => {
        return database.promise().execute(`INSERT INTO session_write_guards (session_hash, revoked, expires) VALUES (?, 1, ?)
            ON DUPLICATE KEY UPDATE revoked = 1, expires = GREATEST(expires, VALUES(expires))`,
        [hashSession(sessionId), Math.floor(Date.now() / 1000) + 86400])
            .then(() => originalDestroy(sessionId, callback), callback);
    };
    store.set = (sessionId, data, callback = () => {}) => {
        const user = data.utenteLoggato;
        if (!user) return originalSet(sessionId, data, callback);
        return (async () => {
            const connection = await database.promise().getConnection();
            try {
                await connection.beginTransaction();
                // Serializes session saves with account deletion and role changes.
                const [[current]] = await connection.execute('SELECT ruolo FROM users WHERE id = ? FOR SHARE', [user.id]);
                if (current?.ruolo === user.ruolo) {
                    const expires = Math.floor((data.cookie?.expires ? new Date(data.cookie.expires).getTime() : Date.now() + 86400000) / 1000);
                    const sessionHash = hashSession(sessionId);
                    await connection.execute('INSERT IGNORE INTO session_write_guards (session_hash, revoked, expires) VALUES (?, 0, ?)', [sessionHash, expires]);
                    const [[guard]] = await connection.execute('SELECT revoked FROM session_write_guards WHERE session_hash = ? FOR UPDATE', [sessionHash]);
                    if (!guard.revoked) {
                        await connection.execute('UPDATE session_write_guards SET expires = GREATEST(expires, ?) WHERE session_hash = ?', [expires, sessionHash]);
                        await connection.execute('INSERT INTO sessions (session_id, expires, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE expires = VALUES(expires), data = VALUES(data)',
                            [sessionId, expires, JSON.stringify(data)]);
                    }
                }
                await connection.commit();
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally { connection.release(); }
        })().then(() => callback(null), callback);
    };
}

async function isSocketSessionCurrent(store, sessionId, user, checkRole = hasCurrentRole) {
    const stored = await new Promise((resolve, reject) => store.get(sessionId,
        (error, value) => error ? reject(error) : resolve(value)));
    return Boolean(stored?.utenteLoggato?.id === user.id
        && (!stored.cookie?.expires || new Date(stored.cookie.expires).getTime() > Date.now())
        && stored.utenteLoggato.ruolo === user.ruolo && await checkRole(user));
}

// verifiedUser esiste soltanto dopo il controllo sul DB per la richiesta corrente.
function requireAuth(req, res, next) {
    if (!req.verifiedUser) return res.status(401).json({ errore: 'Devi accedere.' });
    next();
}

function requireRole(role) {
    return (req, res, next) => requireAuth(req, res, () => {
        if (req.verifiedUser.ruolo !== role) {
            return res.status(403).json({ errore: 'Accesso negato. Area riservata.', code: 'ROLE_REQUIRED' });
        }
        next();
    });
}

module.exports = { requireAuth, requireRole, deleteUserSessions, hasCurrentRole, guardSessionWrites, isSocketSessionCurrent };

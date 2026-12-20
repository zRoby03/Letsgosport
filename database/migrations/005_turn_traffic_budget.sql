-- Quota TURN e credenziali revocabili. Non vengono memorizzate password o token Cloudflare.
CREATE TABLE IF NOT EXISTS turn_traffic_usage (
    scope_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    period_start DATE NOT NULL,
    used_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
    checked_at DATETIME(3) NULL,
    check_failed TINYINT NOT NULL DEFAULT 1,
    PRIMARY KEY (scope_key, period_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS turn_issued_credentials (
    account_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    key_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    username VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3) NULL,
    PRIMARY KEY (account_id, key_id, username),
    KEY active_credentials (account_id, revoked_at, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT IGNORE INTO schema_migrations (name) VALUES ('005_turn_traffic_budget');

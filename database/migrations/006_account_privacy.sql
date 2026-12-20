-- Non-destructive support for upload ownership and retryable physical deletion.
CREATE TABLE IF NOT EXISTS user_media_uploads (
    user_id INT NOT NULL,
    filename VARCHAR(255) NOT NULL,
    PRIMARY KEY (user_id, filename)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE IF NOT EXISTS media_deletion_queue (
    filename VARCHAR(255) NOT NULL PRIMARY KEY,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE IF NOT EXISTS session_write_guards (
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    revoked TINYINT NOT NULL DEFAULT 0,
    expires BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT IGNORE INTO schema_migrations (name) VALUES ('006_account_privacy');

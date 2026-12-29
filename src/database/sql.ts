import { Pool, QueryResult, QueryResultRow } from "pg";
import { Observable, from, throwError, concat } from "rxjs";
import { map, catchError, last } from "rxjs/operators";

// ---------------------------------------------------------------------------
// Connexion
// ---------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL manquant au moment de créer le Pool PostgreSQL");
}

export const db = new Pool({
  connectionString: databaseUrl,
});

// ---------------------------------------------------------------------------
// Helper générique
// ---------------------------------------------------------------------------

function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Observable<T[]> {
  return from(db.query<T>(sql, params)).pipe(
    map((result: QueryResult<T>) => result.rows),
    catchError((err) => throwError(() => new Error(`[DB] ${err.message}`)))
  );
}

function queryOne<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Observable<T | null> {
  return query<T>(sql, params).pipe(map((rows) => rows[0] ?? null));
}

/** Pour INSERT / UPDATE / DELETE sans retour de lignes */
function execute(sql: string, params: unknown[] = []): Observable<void> {
  return from(db.query(sql, params)).pipe(
    map(() => undefined),
    catchError((err) => throwError(() => new Error(`[DB] ${err.message}`)))
  );
}

// ---------------------------------------------------------------------------
// Initialisation des tables
// ---------------------------------------------------------------------------

export function initDb(): Observable<void> {
  const statements = [
    // Utilisateurs vérifiés
    `CREATE TABLE IF NOT EXISTS verified_users (
      guild_id    TEXT NOT NULL,
      user_id     TEXT NOT NULL,
      username    TEXT NOT NULL,
      verified_at TIMESTAMPTZ NOT NULL,
      verified_by TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    )`,

    // Blacklist membres
    `CREATE TABLE IF NOT EXISTS blacklisted_users (
      guild_id        TEXT NOT NULL,
      user_id         TEXT NOT NULL,
      username        TEXT NOT NULL,
      blacklisted_at  TIMESTAMPTZ NOT NULL,
      blacklisted_by  TEXT NOT NULL,
      reason          TEXT,
      PRIMARY KEY (guild_id, user_id)
    )`,

    // Config vérification serveur
    `CREATE TABLE IF NOT EXISTS guild_verification_settings (
      guild_id                    TEXT PRIMARY KEY,
      verified_role_id            TEXT NOT NULL,
      staff_category_id           TEXT NOT NULL,
      staff_role_id               TEXT NOT NULL,
      created_by                  TEXT NOT NULL,
      updated_at                  TIMESTAMPTZ NOT NULL,
      verification_timeout_hours  INTEGER NOT NULL DEFAULT 0,
      use_embed                   BOOLEAN NOT NULL DEFAULT FALSE
    )`,

    // Migration : ajoute la colonne sur les bases déjà existantes
    `ALTER TABLE guild_verification_settings
     ADD COLUMN IF NOT EXISTS use_embed BOOLEAN NOT NULL DEFAULT FALSE`,


    // Questions de vérification par serveur
    `CREATE TABLE IF NOT EXISTS guild_verification_questions (
      id             SERIAL PRIMARY KEY,
      guild_id       TEXT NOT NULL,
      question_order INTEGER NOT NULL,
      question_key   TEXT NOT NULL,
      question_label TEXT NOT NULL,
      question_type  TEXT NOT NULL,
      required       BOOLEAN NOT NULL DEFAULT TRUE
    )`,

    // Anti-spam par serveur
    `CREATE TABLE IF NOT EXISTS guild_spam_settings (
      guild_id          TEXT PRIMARY KEY,
      enabled           BOOLEAN NOT NULL DEFAULT FALSE,
      alert_channel_id  TEXT,
      staff_role_id     TEXT,
      message_threshold INTEGER NOT NULL DEFAULT 6,
      window_seconds    INTEGER NOT NULL DEFAULT 20,
      created_by        TEXT NOT NULL,
      updated_at        TIMESTAMPTZ NOT NULL
    )`,

    // Vérifications en attente
    `CREATE TABLE IF NOT EXISTS pending_verification_submissions (
      guild_id   TEXT NOT NULL,
      user_id    TEXT NOT NULL,
      joined_at  TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    )`,

    // Messages de bienvenue
    `CREATE TABLE IF NOT EXISTS guild_welcome_messages (
      guild_id   TEXT PRIMARY KEY,
      dm_message TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    )`,

    // Paramètres free games
    `CREATE TABLE IF NOT EXISTS free_games_settings (
      guild_id          TEXT PRIMARY KEY,
      channel_id        TEXT NOT NULL,
      enabled           BOOLEAN NOT NULL DEFAULT TRUE,
      include_steam     BOOLEAN NOT NULL DEFAULT TRUE,
      include_epicgames BOOLEAN NOT NULL DEFAULT TRUE,
      include_itchio    BOOLEAN NOT NULL DEFAULT FALSE,
      include_gog       BOOLEAN NOT NULL DEFAULT FALSE,
      created_at        TIMESTAMPTZ DEFAULT NOW(),
      updated_at        TIMESTAMPTZ DEFAULT NOW()
    )`,

    // Publications free games
    `CREATE TABLE IF NOT EXISTS free_games_publications (
      guild_id     TEXT NOT NULL,
      channel_id   TEXT,
      message_id   TEXT,
      free_game_id INTEGER NOT NULL,
      published_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (guild_id, free_game_id)
    )`,

    // Catalogue free games
    `CREATE TABLE IF NOT EXISTS free_games (
      id            SERIAL PRIMARY KEY,
      image_url     TEXT,
      provider_code TEXT NOT NULL,
      title         TEXT NOT NULL,
      promo_url     TEXT NOT NULL,
      expires_at    TIMESTAMPTZ NOT NULL,
      promo_type    TEXT NOT NULL,
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      updated_at    TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (provider_code, promo_url, promo_type)
    )`,

    // Panels de rôles
    `CREATE TABLE IF NOT EXISTS role_panels (
      id          SERIAL PRIMARY KEY,
      guild_id    TEXT NOT NULL,
      channel_id  TEXT NOT NULL,
      message_id  TEXT,
      title       TEXT NOT NULL,
      description TEXT,
      created_by  TEXT NOT NULL,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )`,

    // Options des panels de rôles
    `CREATE TABLE IF NOT EXISTS role_panel_options (
      id           SERIAL PRIMARY KEY,
      panel_id     INTEGER NOT NULL,
      role_id      TEXT NOT NULL,
      label        TEXT NOT NULL,
      emoji        TEXT,
      button_style TEXT DEFAULT 'Secondary',
      position     INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (panel_id) REFERENCES role_panels(id) ON DELETE CASCADE
    )`,

    // Catégories de reaction roles
    `CREATE TABLE IF NOT EXISTS reaction_role_categories (
      id       SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name     TEXT NOT NULL,
      UNIQUE (guild_id, name)
    )`,

    // Entrées de reaction roles
    `CREATE TABLE IF NOT EXISTS reaction_role_entries (
      id          SERIAL PRIMARY KEY,
      category_id INTEGER NOT NULL,
      role_id     TEXT NOT NULL,
      description TEXT NOT NULL,
      emoji       TEXT NOT NULL,
      UNIQUE (category_id, role_id),
      FOREIGN KEY (category_id) REFERENCES reaction_role_categories(id) ON DELETE CASCADE
    )`,

    // Panels de reaction roles
    `CREATE TABLE IF NOT EXISTS reaction_role_panels (
      id          SERIAL PRIMARY KEY,
      category_id INTEGER NOT NULL UNIQUE,
      guild_id    TEXT NOT NULL,
      channel_id  TEXT NOT NULL,
      message_id  TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES reaction_role_categories(id) ON DELETE CASCADE
    )`,

    // Notifications blacklist join
    `CREATE TABLE IF NOT EXISTS guild_blacklist_join_notifications (
      guild_id   TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL
    )`,

    // Serveurs bannis
    `CREATE TABLE IF NOT EXISTS banned_guilds (
      guild_id TEXT PRIMARY KEY
    )`,

    `CREATE TABLE IF NOT EXISTS AUTOKICK_SETTINGS (
      guild_id TEXT PRIMARY KEY,
      days INTEGER NOT NULL,
      text_to_send TEXT
    )`,

    // Déclarations (un user peut se déclarer master ET pet en même temps)
    `CREATE TABLE IF NOT EXISTS master_pet_declarations (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_type TEXT NOT NULL CHECK (role_type IN ('master', 'pet')),
      symbol TEXT,
      declared_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (guild_id, user_id, role_type)
    )`,

    // Contrainte d'unicité du symbole, uniquement parmi les masters (index partiel)
    `CREATE UNIQUE INDEX IF NOT EXISTS master_declarations_symbol_unique
    ON master_pet_declarations (guild_id, symbol)
    WHERE role_type = 'master' AND symbol IS NOT NULL`,

    // Liens confirmés master -> pet
    `CREATE TABLE IF NOT EXISTS master_pet_links (
      id SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      master_id TEXT NOT NULL,
      pet_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (guild_id, master_id, pet_id)
    )`,

    // Demandes en attente
    `CREATE TABLE IF NOT EXISTS master_pet_requests (
      id SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      request_type TEXT NOT NULL CHECK (request_type IN ('master_to_pet', 'pet_to_master')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (guild_id, requester_id, target_id, request_type)
    )`,

    // Paramétrage master / pet
    `CREATE TABLE IF NOT EXISTS master_pet_settings (
      guild_id TEXT PRIMARY KEY,
      reference_channel_id TEXT NOT NULL,
      reference_message_id TEXT NOT NULL
    )`,

    // Paramétrage de la suppression automatique des messages par rôle

    `CREATE TABLE IF NOT EXISTS tracked_role_messages (
      message_id   BIGINT PRIMARY KEY,
      guild_id     BIGINT NOT NULL,
      channel_id   BIGINT NOT NULL,
      author_id    BIGINT NOT NULL,

      content      TEXT NOT NULL,

      deleted_at   TIMESTAMPTZ NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,

    //index dans la table 
    `CREATE INDEX IF NOT EXISTS idx_tracked_role_messages_guild_deleted
    ON tracked_role_messages (guild_id, deleted_at)`,

    // Messages de rappel par serveur (le délai en heures est unique par serveur)
    `CREATE TABLE IF NOT EXISTS guild_reminders (
      guild_id        TEXT NOT NULL,
      delay_hours     INTEGER NOT NULL CHECK (delay_hours > 0),
      message_content TEXT NOT NULL,
      created_by      TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (guild_id, delay_hours)
    )`,

    // Rappels en attente pour chaque membre arrivé
    `CREATE TABLE IF NOT EXISTS pending_member_reminders (
      guild_id    TEXT NOT NULL,
      user_id     TEXT NOT NULL,
      delay_hours INTEGER NOT NULL,
      send_at     TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (guild_id, user_id, delay_hours),
      FOREIGN KEY (guild_id, delay_hours)
        REFERENCES guild_reminders (guild_id, delay_hours) ON DELETE CASCADE
    )`,

    `CREATE INDEX IF NOT EXISTS idx_pending_member_reminders_send_at
    ON pending_member_reminders (send_at)`,

    //logs des messages mentionnant un rôle personnalisé
    `CREATE TABLE IF NOT EXISTS guild_role_mention_log_settings (
    guild_id   TEXT PRIMARY KEY,
    enabled    BOOLEAN NOT NULL DEFAULT TRUE,
    channel_id TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS support_config (
    guild_id          TEXT PRIMARY KEY,
    panel_channel_id  TEXT        NOT NULL,
    panel_message_id  TEXT        NOT NULL,
    created_by        TEXT        NOT NULL,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id                    SERIAL PRIMARY KEY,
    guild_id              TEXT        NOT NULL,
    guild_name            TEXT        NOT NULL,
    user_id               TEXT        NOT NULL,
    user_tag              TEXT        NOT NULL,
    subject               TEXT        NOT NULL,
    description           TEXT        NOT NULL,
    requester_channel_id  TEXT,
    support_channel_id    TEXT,
    support_message_id    TEXT,
    status                TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at             TIMESTAMPTZ,
    closed_by             TEXT
  )`,
  ];

  return from(
    (async () => {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        for (const sql of statements) {
          await client.query(sql);
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    })()
  ).pipe(
    map(() => undefined),
    catchError((err) => throwError(() => new Error(`[DB init] ${err.message}`)))
  );
}

// ---------------------------------------------------------------------------
// verified_users
// ---------------------------------------------------------------------------

export function getVerifiedUser(guildId: string, userId: string): Observable<VerifiedUserRow | null> {
  return queryOne<VerifiedUserRow>(
    "SELECT * FROM verified_users WHERE guild_id = $1 AND user_id = $2",
    [guildId, userId]
  );
}

export function insertVerifiedUser(
  guildId: string,
  userId: string,
  username: string,
  verifiedAt: string,
  verifiedBy: string
): Observable<void> {
  return execute(
    `INSERT INTO verified_users (guild_id, user_id, username, verified_at, verified_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       username    = EXCLUDED.username,
       verified_at = EXCLUDED.verified_at,
       verified_by = EXCLUDED.verified_by`,
    [guildId, userId, username, verifiedAt, verifiedBy]
  );
}

// ---------------------------------------------------------------------------
// blacklisted_users
// ---------------------------------------------------------------------------

export function getBlacklistedUser(guildId: string, userId: string): Observable<BlacklistedUserRow | null> {
  return queryOne<BlacklistedUserRow>(
    "SELECT * FROM blacklisted_users WHERE guild_id = $1 AND user_id = $2",
    [guildId, userId]
  );
}

export function getBlacklistedUsersEverywhere(userId: string): Observable<BlacklistedUserRow[]> {
  return query<BlacklistedUserRow>(
    "SELECT * FROM blacklisted_users WHERE user_id = $1 ORDER BY blacklisted_at DESC",
    [userId]
  );
}

export function insertBlacklistedUser(
  guildId: string,
  userId: string,
  username: string,
  blacklistedAt: string,
  blacklistedBy: string,
  reason: string | null
): Observable<void> {
  return execute(
    `INSERT INTO blacklisted_users (guild_id, user_id, username, blacklisted_at, blacklisted_by, reason)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       username       = EXCLUDED.username,
       blacklisted_at = EXCLUDED.blacklisted_at,
       blacklisted_by = EXCLUDED.blacklisted_by,
       reason         = EXCLUDED.reason`,
    [guildId, userId, username, blacklistedAt, blacklistedBy, reason]
  );
}

export function deleteBlacklistedUser(guildId: string, userId: string): Observable<void> {
  return execute(
    "DELETE FROM blacklisted_users WHERE guild_id = $1 AND user_id = $2",
    [guildId, userId]
  );
}

// ---------------------------------------------------------------------------
// guild_welcome_messages
// ---------------------------------------------------------------------------

export function getGuildWelcomeMessage(guildId: string): Observable<GuildWelcomeMessageRow | null> {
  return queryOne<GuildWelcomeMessageRow>(
    "SELECT * FROM guild_welcome_messages WHERE guild_id = $1",
    [guildId]
  );
}

export function upsertGuildWelcomeMessage(
  guildId: string,
  dmMessage: string,
  updatedAt: string
): Observable<void> {
  return execute(
    `INSERT INTO guild_welcome_messages (guild_id, dm_message, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id) DO UPDATE SET
       dm_message = EXCLUDED.dm_message,
       updated_at = EXCLUDED.updated_at`,
    [guildId, dmMessage, updatedAt]
  );
}

export function deleteGuildWelcomeMessage(guildId: string): Observable<void> {
  return execute(
    "DELETE FROM guild_welcome_messages WHERE guild_id = $1",
    [guildId]
  );
}

// ---------------------------------------------------------------------------
// guild_verification_settings
// ---------------------------------------------------------------------------

export function getGuildVerificationSettings(guildId: string): Observable<GuildVerificationSettingsRow | null> {
  return queryOne<GuildVerificationSettingsRow>(
    "SELECT * FROM guild_verification_settings WHERE guild_id = $1",
    [guildId]
  );
}

export function upsertGuildVerificationSettings(
  guildId: string,
  verifiedRoleId: string,
  staffCategoryId: string,
  staffRoleId: string,
  createdBy: string,
  updatedAt: string,
  verificationTimeoutHours: number,
  useEmbed: boolean
): Observable<void> {
  return execute(
    `INSERT INTO guild_verification_settings
       (guild_id, verified_role_id, staff_category_id, staff_role_id, created_by, updated_at, verification_timeout_hours, use_embed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (guild_id) DO UPDATE SET
       verified_role_id           = EXCLUDED.verified_role_id,
       staff_category_id          = EXCLUDED.staff_category_id,
       staff_role_id              = EXCLUDED.staff_role_id,
       created_by                 = EXCLUDED.created_by,
       updated_at                 = EXCLUDED.updated_at,
       verification_timeout_hours = EXCLUDED.verification_timeout_hours,
       use_embed                  = EXCLUDED.use_embed`,
    [guildId, verifiedRoleId, staffCategoryId, staffRoleId, createdBy, updatedAt, verificationTimeoutHours, useEmbed]
  );
}

// ---------------------------------------------------------------------------
// guild_verification_questions
// ---------------------------------------------------------------------------

export function getGuildVerificationQuestions(guildId: string): Observable<GuildVerificationQuestionRow[]> {
  return query<GuildVerificationQuestionRow>(
    "SELECT * FROM guild_verification_questions WHERE guild_id = $1 ORDER BY question_order ASC",
    [guildId]
  );
}

export function getGuildVerificationQuestionByIndex(guildId: string, offset: number): Observable<GuildVerificationQuestionRow | null> {
  return queryOne<GuildVerificationQuestionRow>(
    `SELECT * FROM guild_verification_questions
     WHERE guild_id = $1
     ORDER BY question_order ASC
     LIMIT 1 OFFSET $2`,
    [guildId, offset]
  );
}

export function insertGuildVerificationQuestion(
  guildId: string,
  questionOrder: number,
  questionKey: string,
  questionLabel: string,
  questionType: string,
  required: boolean
): Observable<void> {
  return execute(
    `INSERT INTO guild_verification_questions
       (guild_id, question_order, question_key, question_label, question_type, required)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [guildId, questionOrder, questionKey, questionLabel, questionType, required]
  );
}

export function updateGuildVerificationQuestion(
  questionLabel: string,
  questionType: string,
  required: boolean,
  id: number
): Observable<void> {
  return execute(
    "UPDATE guild_verification_questions SET question_label = $1, question_type = $2, required = $3 WHERE id = $4",
    [questionLabel, questionType, required, id]
  );
}

export function deleteGuildVerificationQuestions(guildId: string): Observable<void> {
  return execute(
    "DELETE FROM guild_verification_questions WHERE guild_id = $1",
    [guildId]
  );
}

export function deleteGuildVerificationQuestionById(id: number): Observable<void> {
  return execute(
    "DELETE FROM guild_verification_questions WHERE id = $1",
    [id]
  );
}

export function reorderGuildVerificationQuestion(questionOrder: number, id: number): Observable<void> {
  return execute(
    "UPDATE guild_verification_questions SET question_order = $1 WHERE id = $2",
    [questionOrder, id]
  );
}

// ---------------------------------------------------------------------------
// guild_spam_settings
// ---------------------------------------------------------------------------

export function getGuildSpamSettings(guildId: string): Observable<GuildSpamSettingsRow | null> {
  return queryOne<GuildSpamSettingsRow>(
    "SELECT * FROM guild_spam_settings WHERE guild_id = $1",
    [guildId]
  );
}

export function upsertGuildSpamSettings(
  guildId: string,
  enabled: boolean,
  alertChannelId: string | null,
  staffRoleId: string | null,
  messageThreshold: number,
  windowSeconds: number,
  createdBy: string,
  updatedAt: string
): Observable<void> {
  return execute(
    `INSERT INTO guild_spam_settings
       (guild_id, enabled, alert_channel_id, staff_role_id, message_threshold, window_seconds, created_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (guild_id) DO UPDATE SET
       enabled           = EXCLUDED.enabled,
       alert_channel_id  = EXCLUDED.alert_channel_id,
       staff_role_id     = EXCLUDED.staff_role_id,
       message_threshold = EXCLUDED.message_threshold,
       window_seconds    = EXCLUDED.window_seconds,
       created_by        = EXCLUDED.created_by,
       updated_at        = EXCLUDED.updated_at`,
    [guildId, enabled, alertChannelId, staffRoleId, messageThreshold, windowSeconds, createdBy, updatedAt]
  );
}

// ---------------------------------------------------------------------------
// pending_verification_submissions
// ---------------------------------------------------------------------------

export function insertPendingVerificationSubmission(
  guildId: string,
  userId: string,
  joinedAt: string,
  expiresAt: string
): Observable<void> {
  return execute(
    `INSERT INTO pending_verification_submissions (guild_id, user_id, joined_at, expires_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       joined_at  = EXCLUDED.joined_at,
       expires_at = EXCLUDED.expires_at`,
    [guildId, userId, joinedAt, expiresAt]
  );
}

export function deletePendingVerificationSubmission(guildId: string, userId: string): Observable<void> {
  return execute(
    "DELETE FROM pending_verification_submissions WHERE guild_id = $1 AND user_id = $2",
    [guildId, userId]
  );
}

export function getExpiredPendingVerificationSubmissions(now: string): Observable<PendingVerificationSubmissionRow[]> {
  return query<PendingVerificationSubmissionRow>(
    "SELECT * FROM pending_verification_submissions WHERE expires_at <= $1",
    [now]
  );
}

// ---------------------------------------------------------------------------
// free_games_settings
// ---------------------------------------------------------------------------

export function getFreeGamesSettings(guildId: string): Observable<GuildFreeGamesSettingsRow | null> {
  return queryOne<GuildFreeGamesSettingsRow>(
    "SELECT * FROM free_games_settings WHERE guild_id = $1",
    [guildId]
  );
}

export function getEnabledFreeGamesSettings(): Observable<GuildFreeGamesSettingsRow[]> {
  return query<GuildFreeGamesSettingsRow>(
    "SELECT * FROM free_games_settings WHERE enabled = TRUE"
  );
}

export function getAllFreeGamesSettings(): Observable<Pick<GuildFreeGamesSettingsRow, "guild_id" | "channel_id">[]> {
  return query<Pick<GuildFreeGamesSettingsRow, "guild_id" | "channel_id">>(
    "SELECT guild_id, channel_id FROM free_games_settings WHERE enabled = TRUE AND channel_id IS NOT NULL"
  );
}

export function upsertFreeGamesSettings(
  guildId: string,
  channelId: string,
  enabled: boolean,
  includeSteam: boolean,
  includeEpicgames: boolean,
  includeItchio: boolean,
  includeGog: boolean
): Observable<void> {
  return execute(
    `INSERT INTO free_games_settings
       (guild_id, channel_id, enabled, include_steam, include_epicgames, include_itchio, include_gog, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       channel_id        = EXCLUDED.channel_id,
       enabled           = EXCLUDED.enabled,
       include_steam     = EXCLUDED.include_steam,
       include_epicgames = EXCLUDED.include_epicgames,
       include_itchio    = EXCLUDED.include_itchio,
       include_gog       = EXCLUDED.include_gog,
       updated_at        = NOW()`,
    [guildId, channelId, enabled, includeSteam, includeEpicgames, includeItchio, includeGog]
  );
}

// ---------------------------------------------------------------------------
// free_games
// ---------------------------------------------------------------------------

export function getAllFreeGames(): Observable<FreeGameRow[]> {
  return query<FreeGameRow>(
    "SELECT * FROM free_games ORDER BY expires_at ASC"
  );
}

// ---------------------------------------------------------------------------
// free_games_publications
// ---------------------------------------------------------------------------

export function insertFreeGamePublication(
  guildId: string,
  freeGameId: number,
  channelId: string | null,
  messageId: string | null
): Observable<void> {
  return execute(
    `INSERT INTO free_games_publications (guild_id, free_game_id, channel_id, message_id, published_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT DO NOTHING`,
    [guildId, freeGameId, channelId, messageId]
  );
}

export function getPublishedFreeGameIdsForGuild(guildId: string): Observable<{ free_game_id: number }[]> {
  return query<{ free_game_id: number }>(
    "SELECT free_game_id FROM free_games_publications WHERE guild_id = $1",
    [guildId]
  );
}

export function getFreeGamePublicationByMessageId(guildId: string, messageId: string): Observable<{ exists: boolean }> {
  return queryOne<{ "?column?": number }>(
    "SELECT 1 FROM free_games_publications WHERE guild_id = $1 AND message_id = $2",
    [guildId, messageId]
  ).pipe(map((row) => ({ exists: row !== null })));
}

/*
export function getExpiredFreeGamePublications(): Observable<ExpiredFreeGamePublicationRow[]> {
  return query<ExpiredFreeGamePublicationRow>(
    `SELECT fgp.guild_id, fgp.free_game_id, fgp.channel_id, fgp.message_id
     FROM free_games_publications fgp
     INNER JOIN free_games fg ON fg.id = fgp.free_game_id
     WHERE fg.expires_at < NOW()
       AND fgp.channel_id IS NOT NULL
       AND fgp.message_id IS NOT NULL`
  );
}
  */

export function getExpiredFreeGamePublications(): Observable<ExpiredFreeGamePublicationRow[]> {
  return query<ExpiredFreeGamePublicationRow>(
    `select guild_id, free_game_id, channel_id, message_id 
    from free_games_publications 
    where not exists (select 'a' 
          from public.free_games 
          where public.free_games_publications.free_game_id=public.free_games.id
      )`
  );
}


export function deleteFreeGamePublication(guildId: string, freeGameId: number): Observable<void> {
  return execute(
    "DELETE FROM free_games_publications WHERE guild_id = $1 AND free_game_id = $2",
    [guildId, freeGameId]
  );
}

// ---------------------------------------------------------------------------
// role_panels
// ---------------------------------------------------------------------------

export function insertRolePanel(
  guildId: string,
  channelId: string,
  title: string,
  description: string | null,
  createdBy: string
): Observable<RolePanelRow> {
  return queryOne<RolePanelRow>(
    `INSERT INTO role_panels (guild_id, channel_id, title, description, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [guildId, channelId, title, description, createdBy]
  ).pipe(map((row) => row!));
}

export function updateRolePanelMessageId(messageId: string, id: number): Observable<void> {
  return execute(
    "UPDATE role_panels SET message_id = $1 WHERE id = $2",
    [messageId, id]
  );
}

export function getRolePanel(id: number): Observable<RolePanelRow | null> {
  return queryOne<RolePanelRow>(
    "SELECT * FROM role_panels WHERE id = $1",
    [id]
  );
}

export function getRolePanelByMessageId(messageId: string): Observable<RolePanelRow | null> {
  return queryOne<RolePanelRow>(
    "SELECT * FROM role_panels WHERE message_id = $1",
    [messageId]
  );
}

export function getRolePanelsByGuild(guildId: string): Observable<RolePanelRow[]> {
  return query<RolePanelRow>(
    "SELECT * FROM role_panels WHERE guild_id = $1 ORDER BY id DESC",
    [guildId]
  );
}

export function deleteRolePanel(id: number): Observable<void> {
  return execute("DELETE FROM role_panels WHERE id = $1", [id]);
}

// ---------------------------------------------------------------------------
// role_panel_options
// ---------------------------------------------------------------------------

export function insertRolePanelOption(
  panelId: number,
  roleId: string,
  label: string,
  emoji: string | null,
  buttonStyle: string,
  position: number
): Observable<void> {
  return execute(
    `INSERT INTO role_panel_options (panel_id, role_id, label, emoji, button_style, position)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [panelId, roleId, label, emoji, buttonStyle, position]
  );
}

export function getRolePanelOptions(panelId: number): Observable<RolePanelOptionRow[]> {
  return query<RolePanelOptionRow>(
    "SELECT * FROM role_panel_options WHERE panel_id = $1 ORDER BY position ASC",
    [panelId]
  );
}

export function deleteRolePanelOptions(panelId: number): Observable<void> {
  return execute("DELETE FROM role_panel_options WHERE panel_id = $1", [panelId]);
}

// ---------------------------------------------------------------------------
// reaction_role_categories
// ---------------------------------------------------------------------------

export function insertReactionRoleCategory(guildId: string, name: string): Observable<void> {
  return execute(
    "INSERT INTO reaction_role_categories (guild_id, name) VALUES ($1, $2)",
    [guildId, name]
  );
}

export function updateReactionRoleCategory(name: string, guildId: string, oldName: string): Observable<void> {
  return execute(
    "UPDATE reaction_role_categories SET name = $1 WHERE guild_id = $2 AND name = $3",
    [name, guildId, oldName]
  );
}

export function deleteReactionRoleCategory(guildId: string, name: string): Observable<void> {
  return execute(
    "DELETE FROM reaction_role_categories WHERE guild_id = $1 AND name = $2",
    [guildId, name]
  );
}

export function getReactionRoleCategory(guildId: string, name: string): Observable<ReactionRoleCategoryRow | null> {
  return queryOne<ReactionRoleCategoryRow>(
    "SELECT * FROM reaction_role_categories WHERE guild_id = $1 AND name = $2",
    [guildId, name]
  );
}

export function getReactionRoleCategories(guildId: string): Observable<ReactionRoleCategoryRow[]> {
  return query<ReactionRoleCategoryRow>(
    "SELECT * FROM reaction_role_categories WHERE guild_id = $1 ORDER BY name ASC",
    [guildId]
  );
}

// ---------------------------------------------------------------------------
// reaction_role_entries
// ---------------------------------------------------------------------------

export function insertReactionRoleEntry(
  categoryId: number,
  roleId: string,
  description: string,
  emoji: string
): Observable<void> {
  return execute(
    "INSERT INTO reaction_role_entries (category_id, role_id, description, emoji) VALUES ($1, $2, $3, $4)",
    [categoryId, roleId, description, emoji]
  );
}

export function updateReactionRoleEntry(
  description: string | null,
  emoji: string | null,
  roleId: string | null,
  categoryId: number,
  currentRoleId: string
): Observable<void> {
  return execute(
    `UPDATE reaction_role_entries
     SET description = COALESCE($1, description),
         emoji       = COALESCE($2, emoji),
         role_id     = COALESCE($3, role_id)
     WHERE category_id = $4 AND role_id = $5`,
    [description, emoji, roleId, categoryId, currentRoleId]
  );
}

export function deleteReactionRoleEntry(categoryId: number, roleId: string): Observable<void> {
  return execute(
    "DELETE FROM reaction_role_entries WHERE category_id = $1 AND role_id = $2",
    [categoryId, roleId]
  );
}

export function getReactionRoleEntries(categoryId: number): Observable<ReactionRoleEntryRow[]> {
  return query<ReactionRoleEntryRow>(
    "SELECT * FROM reaction_role_entries WHERE category_id = $1 ORDER BY id ASC",
    [categoryId]
  );
}

export function getReactionRoleEntryByEmoji(categoryId: number, emoji: string): Observable<ReactionRoleEntryRow | null> {
  return queryOne<ReactionRoleEntryRow>(
    "SELECT * FROM reaction_role_entries WHERE category_id = $1 AND emoji = $2",
    [categoryId, emoji]
  );
}

// ---------------------------------------------------------------------------
// reaction_role_panels
// ---------------------------------------------------------------------------

export function insertReactionRolePanel(
  categoryId: number,
  guildId: string,
  channelId: string,
  messageId: string
): Observable<void> {
  return execute(
    `INSERT INTO reaction_role_panels (category_id, guild_id, channel_id, message_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (category_id) DO UPDATE SET
       guild_id   = EXCLUDED.guild_id,
       channel_id = EXCLUDED.channel_id,
       message_id = EXCLUDED.message_id`,
    [categoryId, guildId, channelId, messageId]
  );
}

export function getReactionRolePanelByCategory(categoryId: number): Observable<ReactionRolePanelRow | null> {
  return queryOne<ReactionRolePanelRow>(
    "SELECT * FROM reaction_role_panels WHERE category_id = $1",
    [categoryId]
  );
}

export function getReactionRolePanelByMessageId(messageId: string): Observable<ReactionRolePanelRow | null> {
  return queryOne<ReactionRolePanelRow>(
    "SELECT * FROM reaction_role_panels WHERE message_id = $1",
    [messageId]
  );
}

export function deleteReactionRolePanel(categoryId: number): Observable<void> {
  return execute(
    "DELETE FROM reaction_role_panels WHERE category_id = $1",
    [categoryId]
  );
}

// ---------------------------------------------------------------------------
// guild_blacklist_join_notifications
// ---------------------------------------------------------------------------

export function upsertNewComerNotification(guildId: string, channelId: string): Observable<void> {
  return execute(
    `INSERT INTO guild_blacklist_join_notifications (guild_id, channel_id)
     VALUES ($1, $2)
     ON CONFLICT (guild_id) DO UPDATE SET channel_id = EXCLUDED.channel_id`,
    [guildId, channelId]
  );
}

export function getNewComerNotification(guildId: string): Observable<NewComerNotificationRow | null> {
  return queryOne<NewComerNotificationRow>(
    "SELECT * FROM guild_blacklist_join_notifications WHERE guild_id = $1",
    [guildId]
  );
}

export function deleteNewComerNotification(guildId: string): Observable<void> {
  return execute(
    "DELETE FROM guild_blacklist_join_notifications WHERE guild_id = $1",
    [guildId]
  );
}

// ---------------------------------------------------------------------------
// banned_guilds
// ---------------------------------------------------------------------------

export function getBannedGuild(guildId: string): Observable<boolean> {
  return queryOne<{ "?column?": number }>(
    "SELECT 1 FROM banned_guilds WHERE guild_id = $1 LIMIT 1",
    [guildId]
  ).pipe(map((row) => row !== null));
}

// ---------------------------------------------------------------------------
// autokick

export function upsertAutokickNewMembers(guildId: string, days: number, text_to_send: string): Observable<void> {
  return execute(
    `INSERT INTO AUTOKICK_SETTINGS (guild_id, days, text_to_send)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id) DO UPDATE SET days = EXCLUDED.days, text_to_send = EXCLUDED.text_to_send`,
    [guildId, days, text_to_send]
  );
}

export function getAutokickNewMembers(guildId: string): Observable<AutokickSettingsRow | null> {
  return queryOne<AutokickSettingsRow>(
    "SELECT * FROM AUTOKICK_SETTINGS WHERE guild_id = $1",
    [guildId]
  );
}

// ---------------------------------------------------------------------------
// master / pet relationships
// ---------------------------------------------------------------------------

export function declareMasterPetRole(guildId: string, userId: string, role: RoleType, symbol?: string): Observable<void> {
  return execute(
    `INSERT INTO master_pet_declarations (guild_id, user_id, role_type, symbol)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id, user_id, role_type) DO UPDATE SET symbol = $4`,
    [guildId, userId, role, symbol ?? null]
  );
}

export function undeclareMasterPetRole(guildId: string, userId: string, role: RoleType): Observable<void> {
  return execute(
    `DELETE FROM master_pet_declarations WHERE guild_id = $1 AND user_id = $2 AND role_type = $3`,
    [guildId, userId, role]
  );
}

export function createMasterPetRoleRequest(
  guildId: string, requesterId: string, targetId: string, requestType: RequestType
): Observable<MasterPetRequest | null> {
  return queryOne(
    `INSERT INTO master_pet_requests (guild_id, requester_id, target_id, request_type)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id, requester_id, target_id, request_type)
     DO UPDATE SET created_at = NOW()
     RETURNING id, guild_id AS "guildId", requester_id AS "requesterId",
               target_id AS "targetId", request_type AS "requestType"`,
    [guildId, requesterId, targetId, requestType]
  );
}

export function getMasterPetRoleRequest(id: number): Observable<MasterPetRequest | null> {
  return queryOne(
    `SELECT id, guild_id AS "guildId", requester_id AS "requesterId",
            target_id AS "targetId", request_type AS "requestType"
     FROM master_pet_requests WHERE id = $1`,
    [id]
  );
}

export function deleteMasterPetRoleRequest(id: number): Observable<void> {
  return execute(`DELETE FROM master_pet_requests WHERE id = $1`, [id]);
}

export function createMasterPetRoleLink(guildId: string, masterId: string, petId: string): Observable<void> {
  return execute(
    `INSERT INTO master_pet_links (guild_id, master_id, pet_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, master_id, pet_id) DO NOTHING`,
    [guildId, masterId, petId]
  );
}

export function removeMasterPetRoleLink(guildId: string, userId: string, otherId: string): Observable<void> {
  return execute(
    `DELETE FROM master_pet_links
     WHERE guild_id = $1
       AND ((master_id = $2 AND pet_id = $3) OR (master_id = $3 AND pet_id = $2))`,
    [guildId, userId, otherId]
  );
}

export function hasMasterPetRoleLink(guildId: string, userId: string, otherId: string): Observable<boolean> {
  return queryOne(
    `SELECT 1 FROM master_pet_links
     WHERE guild_id = $1
       AND ((master_id = $2 AND pet_id = $3) OR (master_id = $3 AND pet_id = $2))`,
    [guildId, userId, otherId]
  ).pipe(map(row => !!row));
}

// Vérifie si un user a déclaré un rôle donné (master OU pet) — indépendant de tout lien avec un autre membre
export function hasDeclaredMasterPetRole(guildId: string, userId: string, role: RoleType): Observable<boolean> {
  return queryOne(
    `SELECT 1 FROM master_pet_declarations WHERE guild_id = $1 AND user_id = $2 AND role_type = $3`,
    [guildId, userId, role]
  ).pipe(map(row => !!row));
}

export function purgeMasterPetRoleUser(guildId: string, userId: string): Observable<void> {
  return concat(
    execute(`DELETE FROM master_pet_declarations WHERE guild_id = $1 AND user_id = $2`, [guildId, userId]),
    execute(`DELETE FROM master_pet_links WHERE guild_id = $1 AND (master_id = $2 OR pet_id = $2)`, [guildId, userId]),
    execute(`DELETE FROM master_pet_requests WHERE guild_id = $1 AND (requester_id = $2 OR target_id = $2)`, [guildId, userId]),
  ).pipe(
    map(() => undefined),
    last()
  );
}

export function listDeclaredMasterPetUsers(guildId: string, role: RoleType): Observable<string[]> {
  return query<{ user_id: string }>(
    `SELECT user_id FROM master_pet_declarations WHERE guild_id = $1 AND role_type = $2`,
    [guildId, role]
  ).pipe(map(rows => rows.map(r => r.user_id)));
}

export function listAllDeclaredMasterPetUsers(guildId: string): Observable<string[]> {
  return query<{ user_id: string }>(
    `SELECT DISTINCT user_id FROM master_pet_declarations WHERE guild_id = $1`,
    [guildId]
  ).pipe(map(rows => rows.map(r => r.user_id)));
}

export function getDeclaredMasterPetRolesForUser(guildId: string, userId: string): Observable<RoleType[]> {
  return query<{ role_type: RoleType }>(
    `SELECT role_type FROM master_pet_declarations WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  ).pipe(map(rows => rows.map(r => r.role_type)));
}

export function getMastersOfUser(guildId: string, petId: string): Observable<string[]> {
  return query<{ master_id: string }>(
    `SELECT master_id FROM master_pet_links WHERE guild_id = $1 AND pet_id = $2`,
    [guildId, petId]
  ).pipe(map(rows => rows.map(r => r.master_id)));
}

export function getPetsOfUser(guildId: string, masterId: string): Observable<string[]> {
  return query<{ pet_id: string }>(
    `SELECT pet_id FROM master_pet_links WHERE guild_id = $1 AND master_id = $2`,
    [guildId, masterId]
  ).pipe(map(rows => rows.map(r => r.pet_id)));
}

// sql.ts

export function setMasterPetReferenceMessage(
  guildId: string, channelId: string, messageId: string
): Observable<void> {
  return execute(
    `INSERT INTO master_pet_settings(guild_id, reference_channel_id, reference_message_id)
     VALUES($1, $2, $3)
     ON CONFLICT(guild_id) DO UPDATE SET reference_channel_id = $2, reference_message_id = $3`,
    [guildId, channelId, messageId]
  );
}

export function getMasterPetReferenceMessage(
  guildId: string
): Observable<{ referenceChannelId: string; referenceMessageId: string } | null> {
  return queryOne(
    `SELECT reference_channel_id AS "referenceChannelId", reference_message_id AS "referenceMessageId"
     FROM master_pet_settings WHERE guild_id = $1`,
    [guildId]
  );
}


export function isMasterSymbolTaken(guildId: string, symbol: string, excludeUserId: string): Observable<boolean> {
  return queryOne(
    `SELECT 1 FROM master_pet_declarations
     WHERE guild_id = $1 AND role_type = 'master' AND symbol = $2 AND user_id != $3`,
    [guildId, symbol, excludeUserId]
  ).pipe(map(row => !!row));
}

export function getMasterSymbolsForGuild(guildId: string): Observable<{ userId: string; symbol: string }[]> {
  return query<{ user_id: string; symbol: string }>(
    `SELECT user_id, symbol FROM master_pet_declarations
     WHERE guild_id = $1 AND role_type = 'master' AND symbol IS NOT NULL
     ORDER BY declared_at ASC`,
    [guildId]
  ).pipe(map(rows => rows.map(r => ({ userId: r.user_id, symbol: r.symbol }))));
}

export function getMasterSymbolForUser(guildId: string, userId: string): Observable<string | null> {
  return queryOne<{ symbol: string | null }>(
    `SELECT symbol FROM master_pet_declarations
     WHERE guild_id = $1 AND user_id = $2 AND role_type = 'master'`,
    [guildId, userId]
  ).pipe(map(row => row?.symbol ?? null));
}

export function getGuildReminders(guildId: string): Observable<GuildReminderRow[]> {
  return query<GuildReminderRow>(
    "SELECT * FROM guild_reminders WHERE guild_id = $1 ORDER BY delay_hours ASC",
    [guildId]
  );
}

/** Retourne la ligne créée, ou null si ce délai existe déjà sur ce serveur */
export function insertGuildReminder(
  guildId: string,
  delayHours: number,
  messageContent: string,
  createdBy: string
): Observable<GuildReminderRow | null> {
  return queryOne<GuildReminderRow>(
    `INSERT INTO guild_reminders (guild_id, delay_hours, message_content, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id, delay_hours) DO NOTHING
     RETURNING *`,
    [guildId, delayHours, messageContent, createdBy]
  );
}

/** true si une ligne a été supprimée (les rappels en attente partent en cascade) */
export function deleteGuildReminder(guildId: string, delayHours: number): Observable<boolean> {
  return query<{ delay_hours: number }>(
    "DELETE FROM guild_reminders WHERE guild_id = $1 AND delay_hours = $2 RETURNING delay_hours",
    [guildId, delayHours]
  ).pipe(map((rows) => rows.length > 0));
}

/** Programme tous les rappels configurés du serveur pour un nouveau membre */
export function schedulePendingMemberReminders(guildId: string, userId: string): Observable<void> {
  return execute(
    `INSERT INTO pending_member_reminders (guild_id, user_id, delay_hours, send_at)
     SELECT guild_id, $2, delay_hours, NOW() + (delay_hours * INTERVAL '1 hour')
     FROM guild_reminders
     WHERE guild_id = $1
     ON CONFLICT DO NOTHING`,
    [guildId, userId]
  );
}

/** Annule tous les rappels en attente d'un membre (vérification lancée, départ, ban, kick...) */
export function cancelPendingMemberReminders(guildId: string, userId: string): Observable<void> {
  return execute(
    "DELETE FROM pending_member_reminders WHERE guild_id = $1 AND user_id = $2",
    [guildId, userId]
  );
}

/** Récupère ET supprime atomiquement les rappels arrivés à échéance */
export function claimDueMemberReminders(): Observable<DueMemberReminderRow[]> {
  return query<DueMemberReminderRow>(
    `DELETE FROM pending_member_reminders p
     USING guild_reminders r
     WHERE p.guild_id = r.guild_id
       AND p.delay_hours = r.delay_hours
       AND p.send_at <= NOW()
     RETURNING p.guild_id, p.user_id, p.delay_hours, r.message_content`
  );
}

export function getGuildRoleMentionLogSettings(guildId: string): Observable<GuildRoleMentionLogSettingsRow | null> {
  return queryOne<GuildRoleMentionLogSettingsRow>(
    "SELECT * FROM guild_role_mention_log_settings WHERE guild_id = $1",
    [guildId]
  );
}

export function upsertGuildRoleMentionLogSettings(
  guildId: string,
  enabled: boolean,
  channelId: string,
  updatedBy: string,
  updatedAt: string
): Observable<void> {
  return execute(
    `INSERT INTO guild_role_mention_log_settings (guild_id, enabled, channel_id, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id) DO UPDATE SET
       enabled    = EXCLUDED.enabled,
       channel_id = EXCLUDED.channel_id,
       updated_by = EXCLUDED.updated_by,
       updated_at = EXCLUDED.updated_at`,
    [guildId, enabled, channelId, updatedBy, updatedAt]
  );
}

// ---------------------------------------------------------------------------
// support_config / support_tickets
// ---------------------------------------------------------------------------

export function getSupportConfig(guildId: string): Observable<SupportConfigRow | null> {
  return queryOne<SupportConfigRow>(
    "SELECT * FROM support_config WHERE guild_id = $1",
    [guildId]
  );
}

export function upsertSupportConfig(
  guildId: string,
  panelChannelId: string,
  panelMessageId: string,
  createdBy: string
): Observable<void> {
  return execute(
    `INSERT INTO support_config (guild_id, panel_channel_id, panel_message_id, created_by, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       panel_channel_id = EXCLUDED.panel_channel_id,
       panel_message_id = EXCLUDED.panel_message_id,
       created_by       = EXCLUDED.created_by,
       updated_at       = NOW()`,
    [guildId, panelChannelId, panelMessageId, createdBy]
  );
}

export function insertSupportTicket(
  guildId: string,
  guildName: string,
  userId: string,
  userTag: string,
  subject: string,
  description: string
): Observable<SupportTicketRow> {
  return queryOne<SupportTicketRow>(
    `INSERT INTO support_tickets (guild_id, guild_name, user_id, user_tag, subject, description)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [guildId, guildName, userId, userTag, subject, description]
  ).pipe(map((row) => row!));
}

export function getSupportTicket(id: number): Observable<SupportTicketRow | null> {
  return queryOne<SupportTicketRow>(
    "SELECT * FROM support_tickets WHERE id = $1",
    [id]
  );
}

/** Ticket encore ouvert créé par ce membre sur ce serveur */
export function getOpenSupportTicketByRequester(guildId: string, userId: string): Observable<SupportTicketRow | null> {
  return queryOne<SupportTicketRow>(
    `SELECT * FROM support_tickets
     WHERE guild_id = $1 AND user_id = $2 AND status = 'open'
     ORDER BY id DESC LIMIT 1`,
    [guildId, userId]
  );
}

export function updateSupportTicketChannels(
  id: number,
  requesterChannelId: string,
  supportChannelId: string,
  supportMessageId: string
): Observable<void> {
  return execute(
    `UPDATE support_tickets
     SET requester_channel_id = $2, support_channel_id = $3, support_message_id = $4
     WHERE id = $1`,
    [id, requesterChannelId, supportChannelId, supportMessageId]
  );
}

/** Clôture atomique : renvoie null si le ticket était déjà clôturé (anti double-clic) */
export function closeSupportTicket(id: number, closedBy: string): Observable<SupportTicketRow | null> {
  return queryOne<SupportTicketRow>(
    `UPDATE support_tickets
     SET status = 'closed', closed_at = NOW(), closed_by = $2
     WHERE id = $1 AND status = 'open'
     RETURNING *`,
    [id, closedBy]
  );
}

export function deleteSupportTicket(id: number): Observable<void> {
  return execute("DELETE FROM support_tickets WHERE id = $1", [id]);
}

export function getSupportTicketBySupportChannel(channelId: string): Observable<SupportTicketRow | null> {
  return queryOne<SupportTicketRow>(
    "SELECT * FROM support_tickets WHERE support_channel_id = $1",
    [channelId]
  );
}

export function listOpenSupportTickets(): Observable<SupportTicketRow[]> {
  return query<SupportTicketRow>(
    "SELECT * FROM support_tickets WHERE status = 'open' ORDER BY id ASC"
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VerifiedUserRow = {
  user_id: string;
  username: string;
  verified_at: string;
  verified_by: string;
};

export type SetupVerificationPermissionRow = {
  guild_id: string;
  created_at: string;
};

export type BlacklistedUserRow = {
  guild_id: string;
  user_id: string;
  username: string;
  blacklisted_at: string;
  blacklisted_by: string;
  reason: string | null;
};

export type AuthorizedGuildRow = {
  guild_id: string;
};

export type GuildVerificationQuestionRow = {
  id: number;
  guild_id: string;
  question_order: number;
  question_key: string;
  question_label: string;
  question_type: string;
  required: boolean;
};

export type GuildVerificationSettingsRow = {
  guild_id: string;
  verified_role_id: string;
  staff_category_id: string;
  staff_role_id: string;
  created_by: string;
  updated_at: string;
  verification_timeout_hours: number;
  use_embed: boolean;
};

export type GuildSpamSettingsRow = {
  guild_id: string;
  enabled: boolean;
  alert_channel_id: string | null;
  staff_role_id: string | null;
  message_threshold: number;
  window_seconds: number;
  created_by: string;
  updated_at: string;
};

export type GuildWelcomeMessageRow = {
  guild_id: string;
  dm_message: string;
  updated_at: string;
};

export type GuildFreeGamesSettingsRow = {
  guild_id: string;
  channel_id: string;
  enabled: boolean;
  include_steam: boolean;
  include_epicgames: boolean;
  include_itchio: boolean;
  include_gog: boolean;
  created_at: string;
  updated_at: string;
};

export type FreeGameRow = {
  id: number;
  image_url: string | null;
  provider_code: string;
  title: string;
  promo_url: string;
  expires_at: string;
  promo_type: string;
  created_at: string;
  updated_at: string;
};

export type ExpiredFreeGamePublicationRow = {
  guild_id: string;
  free_game_id: number;
  channel_id: string;
  message_id: string;
};

export type PendingVerificationSubmissionRow = {
  guild_id: string;
  user_id: string;
  joined_at: string;
  expires_at: string;
};

export type RolePanelRow = {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  title: string;
  description: string | null;
  created_by: string;
  created_at: string;
};

export type RolePanelOptionRow = {
  id: number;
  panel_id: number;
  role_id: string;
  label: string;
  emoji: string | null;
  button_style: string;
  position: number;
};

export type ReactionRoleCategoryRow = {
  id: number;
  guild_id: string;
  name: string;
};

export type ReactionRoleEntryRow = {
  id: number;
  category_id: number;
  role_id: string;
  description: string;
  emoji: string;
};

export type ReactionRolePanelRow = {
  id: number;
  category_id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
};

export type NewComerNotificationRow = {
  guild_id: string;
  channel_id: string;
};

export type AutokickSettingsRow = {
  guild_id: string;
  days: number;
  text_to_send: string;
};

export type RoleType = 'master' | 'pet';
export type RequestType = 'master_to_pet' | 'pet_to_master';

export interface MasterPetRequest {
  id: number;
  guildId: string;
  requesterId: string;
  targetId: string;
  requestType: RequestType;
}

export type GuildReminderRow = {
  guild_id: string;
  delay_hours: number;
  message_content: string;
  created_by: string;
  created_at: string;
};

export type DueMemberReminderRow = {
  guild_id: string;
  user_id: string;
  delay_hours: number;
  message_content: string;
};

export type GuildRoleMentionLogSettingsRow = {
  guild_id: string;
  enabled: boolean;
  channel_id: string;
  updated_by: string;
  updated_at: string;
};

export type SupportConfigRow = {
  guild_id: string;
  panel_channel_id: string;
  panel_message_id: string;
  created_by: string;
  updated_at: string;
};

export type SupportTicketRow = {
  id: number;
  guild_id: string;
  guild_name: string;
  user_id: string;
  user_tag: string;
  subject: string;
  description: string;
  requester_channel_id: string | null;
  support_channel_id: string | null;
  support_message_id: string | null;
  status: 'open' | 'closed';
  created_at: string;
  closed_at: string | null;
  closed_by: string | null;
};
import { DatabaseSync } from "node:sqlite";
import type {
  ConfirmationStatus,
  ConversationMessage,
  KnownContact,
  PendingConfirmation,
  RoutineType,
} from "./ports.js";

export interface SqliteStore {
  addMessage(role: "user" | "assistant", content: string, createdAt: Date): void;
  getRecentMessages(now: Date, limit?: number, windowHours?: number): ConversationMessage[];
  savePendingConfirmation(confirmation: PendingConfirmation): void;
  getPendingConfirmation(id: string): PendingConfirmation | undefined;
  claimConfirmation(
    id: string,
    nextStatus: Extract<ConfirmationStatus, "confirmed" | "cancelled" | "expired">,
  ): PendingConfirmation | undefined;
  hasRoutineRun(routineType: RoutineType, localDate: string): boolean;
  recordRoutineRun(routineType: RoutineType, localDate: string, ranAt: Date): boolean;
  upsertKnownContact(contact: KnownContact): void;
  findKnownContact(aliasOrName: string): KnownContact | undefined;
  listKnownContacts(): KnownContact[];
  close(): void;
}

function normalizeAlias(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

export function createSqliteStore(dbPath: string): SqliteStore {
  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_confirmations (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired')),
      message_id TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routine_runs (
      routine_type TEXT NOT NULL,
      local_date TEXT NOT NULL,
      ran_at TEXT NOT NULL,
      PRIMARY KEY (routine_type, local_date)
    );

    CREATE TABLE IF NOT EXISTS known_contacts (
      alias_normalized TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL
    );
  `);

  return {
    addMessage(role, content, createdAt) {
      db.prepare(
        "INSERT INTO conversation_messages (role, content, created_at) VALUES (?, ?, ?)",
      ).run(role, content, createdAt.toISOString());
    },

    getRecentMessages(now, limit = 20, windowHours = 24) {
      const cutoff = new Date(now.getTime() - windowHours * 60 * 60 * 1000).toISOString();
      const rows = db
        .prepare(
          `SELECT role, content, created_at
           FROM conversation_messages
           WHERE created_at >= ?
           ORDER BY id DESC
           LIMIT ?`,
        )
        .all(cutoff, limit) as Array<{
        role: "user" | "assistant";
        content: string;
        created_at: string;
      }>;

      return rows.reverse().map((r) => ({
        role: r.role,
        content: r.content,
        createdAt: r.created_at,
      }));
    },

    savePendingConfirmation(confirmation) {
      db.prepare(
        `INSERT INTO pending_confirmations (id, action_type, payload_json, status, message_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        confirmation.id,
        confirmation.actionType,
        JSON.stringify(confirmation.payload),
        confirmation.status,
        confirmation.messageId ?? null,
        confirmation.createdAt,
        confirmation.expiresAt,
      );
    },

    getPendingConfirmation(id) {
      const row = db
        .prepare(
          `SELECT id, action_type, payload_json, status, message_id, created_at, expires_at
           FROM pending_confirmations WHERE id = ?`,
        )
        .get(id) as
        | {
            id: string;
            action_type: PendingConfirmation["actionType"];
            payload_json: string;
            status: ConfirmationStatus;
            message_id: string | null;
            created_at: string;
            expires_at: string;
          }
        | undefined;

      if (!row) return undefined;
      return {
        id: row.id,
        actionType: row.action_type,
        payload: JSON.parse(row.payload_json) as Record<string, unknown>,
        status: row.status,
        messageId: row.message_id ?? undefined,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      };
    },

    claimConfirmation(id, nextStatus) {
      const result = db
        .prepare(
          `UPDATE pending_confirmations
           SET status = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(nextStatus, id);

      if (result.changes === 0) {
        return undefined;
      }

      return this.getPendingConfirmation(id);
    },

    hasRoutineRun(routineType, localDate) {
      const row = db
        .prepare(
          `SELECT 1 FROM routine_runs WHERE routine_type = ? AND local_date = ?`,
        )
        .get(routineType, localDate);
      return Boolean(row);
    },

    recordRoutineRun(routineType, localDate, ranAt) {
      const result = db
        .prepare(
          `INSERT OR IGNORE INTO routine_runs (routine_type, local_date, ran_at)
           VALUES (?, ?, ?)`,
        )
        .run(routineType, localDate, ranAt.toISOString());
      return result.changes > 0;
    },

    upsertKnownContact(contact) {
      const key = normalizeAlias(contact.alias);
      db.prepare(
        `INSERT INTO known_contacts (alias_normalized, alias, name, email)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(alias_normalized) DO UPDATE SET
           alias = excluded.alias,
           name = excluded.name,
           email = excluded.email`,
      ).run(key, contact.alias, contact.name, contact.email);
    },

    findKnownContact(aliasOrName) {
      const key = normalizeAlias(aliasOrName);
      const exact = db
        .prepare(
          `SELECT alias, name, email FROM known_contacts WHERE alias_normalized = ?`,
        )
        .get(key) as KnownContact | undefined;
      if (exact) return exact;

      const all = this.listKnownContacts();
      return all.find(
        (c) =>
          normalizeAlias(c.name) === key ||
          key.includes(normalizeAlias(c.alias)),
      );
    },

    listKnownContacts() {
      return db
        .prepare(`SELECT alias, name, email FROM known_contacts ORDER BY alias`)
        .all() as unknown as KnownContact[];
    },

    close() {
      db.close();
    },
  };
}

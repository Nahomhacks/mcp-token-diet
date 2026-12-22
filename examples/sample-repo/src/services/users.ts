import { randomUUID } from "node:crypto";
import type { Database } from "../db.js";

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: Date;
  disabled: boolean;
}

export type NewUser = Pick<User, "email" | "displayName">;

export class UserNotFoundError extends Error {
  constructor(readonly userId: string) {
    super(`User ${userId} does not exist`);
    this.name = "UserNotFoundError";
  }
}

export class UserService {
  private readonly cache = new Map<string, User>();

  constructor(private readonly db: Database) {}

  async create(input: NewUser): Promise<User> {
    const email = input.email.trim().toLowerCase();
    if (!email.includes("@")) {
      throw new Error("A valid email address is required");
    }
    const existing = await this.db.query<User>("SELECT * FROM users WHERE email = ?", [email]);
    if (existing.length > 0) {
      throw new Error(`Email ${email} is already registered`);
    }
    const user: User = {
      id: randomUUID(),
      email,
      displayName: input.displayName.trim() || email.split("@")[0]!,
      createdAt: new Date(),
      disabled: false,
    };
    await this.db.execute("INSERT INTO users VALUES (?, ?, ?, ?, ?)", [
      user.id,
      user.email,
      user.displayName,
      user.createdAt.toISOString(),
      0,
    ]);
    this.cache.set(user.id, user);
    return user;
  }

  async get(id: string): Promise<User> {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const rows = await this.db.query<User>("SELECT * FROM users WHERE id = ?", [id]);
    const user = rows[0];
    if (!user) throw new UserNotFoundError(id);
    this.cache.set(id, user);
    return user;
  }

  async disable(id: string): Promise<void> {
    const user = await this.get(id);
    if (user.disabled) return;
    await this.db.execute("UPDATE users SET disabled = 1 WHERE id = ?", [id]);
    this.cache.set(id, { ...user, disabled: true });
  }

  async search(term: string, limit = 20): Promise<User[]> {
    const pattern = `%${term.replace(/[%_]/g, "\\$&")}%`;
    const rows = await this.db.query<User>(
      "SELECT * FROM users WHERE email LIKE ? OR displayName LIKE ? LIMIT ?",
      [pattern, pattern, Math.min(limit, 100)],
    );
    return rows.filter((row) => !row.disabled);
  }
}

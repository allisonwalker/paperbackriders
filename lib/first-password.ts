import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  SETUP_EMAIL_RATE_LIMIT,
  SETUP_TOKEN_TTL_SECONDS,
  logAuthFailure,
  normalizeEmail,
  resolveSetupOrigin,
  type AuthEnv,
} from "./auth-policy";
import {
  createPostgresRateLimitStorage,
  hashedEmailRateLimitKey,
  type AuthRateLimitStorage,
} from "./auth-rate-limit";
import { account, passwordSetupToken, user } from "./db/auth-schema";
import { getDb } from "./db/client";
import { members } from "./db/schema";
import {
  buildFirstPasswordLink,
  deliverFirstPasswordLink,
  isResendConfigured,
} from "./first-password-mail";
import { memberDisplayName } from "./members";

export const SETUP_REQUEST_SENT_MESSAGE =
  "If that address is on the club list and hasn\u2019t set a password yet, a setup link is on its way.";
export const SETUP_REQUEST_INVALID_EMAIL_MESSAGE = "Enter a valid email address.";
export const SETUP_REQUEST_UNAVAILABLE_MESSAGE = "Setup links are unavailable right now. Please try again.";
export const SETUP_LINK_INVALID_MESSAGE = "This setup link is invalid or has expired.";
export const SETUP_COMPLETE_UNAVAILABLE_MESSAGE =
  "We couldn\u2019t finish setting your password right now. Please try again.";
export const SETUP_CREATED_SIGN_IN_MESSAGE = "Your password is set. Sign in on the login page to continue.";

const SETUP_RATE_LIMIT_PATH = "/first-password/request";
const TOKEN_PRUNE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_NAME_LENGTH = 100;
const PLAUSIBLE_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export type MemberPasswordState = "not-found" | "inactive" | "has-password" | "needs-password";

export type SetupRequestState = {
  status: "idle" | "sent" | "invalid" | "error";
  message?: string;
  email?: string;
};

export type SetupFieldErrors = {
  password?: string;
  firstName?: string;
  lastName?: string;
};

export type SetupFormState = {
  status: "idle" | "invalid-input" | "invalid-token" | "created-sign-in-required" | "error";
  message?: string;
  errors?: SetupFieldErrors;
  firstName?: string;
  lastName?: string;
};

export type SetupCompleteOutcome =
  | { status: "completed"; next: "/" }
  | Exclude<SetupFormState, { status: "idle" }>;

export type FirstPasswordStore = {
  getMemberPasswordState: (email: string) => Promise<MemberPasswordState>;
  storeToken: (input: {
    tokenHash: string;
    email: string;
    expiresAt: Date;
    createdAt: Date;
  }) => Promise<void>;
  deleteToken: (tokenHash: string) => Promise<void>;
  isTokenUsable: (tokenHash: string, now: Date) => Promise<boolean>;
  consumeAndCreateAccount: (input: {
    tokenHash: string;
    now: Date;
    passwordHash: string;
    firstName: string;
    lastName: string;
  }) => Promise<{ ok: true; email: string; userId: string } | { ok: false; reason: "invalid-token" }>;
};

export type RequestFirstPasswordDeps = {
  incomingHeaders: Headers;
  env?: AuthEnv;
  store?: FirstPasswordStore;
  rateLimitStorage?: AuthRateLimitStorage;
  deliver?: (input: { email: string; link: string; env: AuthEnv }) => Promise<void>;
  /**
   * Runs the send after the response. Waiting on the mail provider only for
   * listed addresses would let response time reveal who is on the list.
   */
  defer?: (task: () => Promise<void>) => void;
  generateToken?: () => string;
  now?: () => number;
};

export type CompleteFirstPasswordDeps = {
  env?: AuthEnv;
  store?: FirstPasswordStore;
  hash?: (password: string) => Promise<string>;
  signInNewMember: (email: string, password: string) => Promise<boolean>;
  now?: () => number;
};

export function generateSetupToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSetupToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function isPlausibleSetupToken(value: unknown): value is string {
  return typeof value === "string" && PLAUSIBLE_TOKEN.test(value);
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replaceAll(/[\u0000\r\n\t]+/g, " ").replaceAll(/ {2,}/g, " ").trim();
}

export function validateFirstPasswordInput(input: {
  password: unknown;
  firstName: unknown;
  lastName: unknown;
}):
  | { ok: true; password: string; firstName: string; lastName: string }
  | { ok: false; errors: SetupFieldErrors; firstName: string; lastName: string } {
  const password = typeof input.password === "string" ? input.password : "";
  const firstName = cleanName(input.firstName);
  const lastName = cleanName(input.lastName);
  const errors: SetupFieldErrors = {};

  if (password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  } else if (password.length > MAX_PASSWORD_LENGTH) {
    errors.password = `Password must be at most ${MAX_PASSWORD_LENGTH} characters.`;
  }

  if (!firstName) {
    errors.firstName = "Enter your first name.";
  } else if (firstName.length > MAX_NAME_LENGTH) {
    errors.firstName = "First name is too long.";
  }

  if (!lastName) {
    errors.lastName = "Enter your last name.";
  } else if (lastName.length > MAX_NAME_LENGTH) {
    errors.lastName = "Last name is too long.";
  }

  if (errors.password || errors.firstName || errors.lastName) {
    return { ok: false, errors, firstName, lastName };
  }

  return { ok: true, password, firstName, lastName };
}

export async function requestFirstPasswordLink(
  input: { email: unknown },
  deps: RequestFirstPasswordDeps,
): Promise<SetupRequestState> {
  const env = deps.env ?? process.env;
  const rawEmail = typeof input.email === "string" ? input.email.trim() : "";
  const email = normalizeEmail(rawEmail);
  if (!email) {
    return { status: "invalid", message: SETUP_REQUEST_INVALID_EMAIL_MESSAGE, email: rawEmail };
  }

  const origin = resolveSetupOrigin(deps.incomingHeaders, env);
  if (!origin || (!deps.deliver && !isResendConfigured(env))) {
    logAuthFailure(
      new Error(origin ? "Resend configuration missing for first-password link" : "Disallowed setup origin"),
      env,
    );
    return { status: "error", message: SETUP_REQUEST_UNAVAILABLE_MESSAGE, email: rawEmail };
  }

  const store = deps.store ?? dbFirstPasswordStore();
  const rateLimitStorage = deps.rateLimitStorage ?? createPostgresRateLimitStorage(deps.now);
  const deliver = deps.deliver ?? ((args) => deliverFirstPasswordLink(args));
  const createToken = deps.generateToken ?? generateSetupToken;
  const now = deps.now ?? (() => Date.now());

  let state: MemberPasswordState;
  try {
    state = await store.getMemberPasswordState(email);
  } catch (error) {
    logAuthFailure(error, env);
    return { status: "error", message: SETUP_REQUEST_UNAVAILABLE_MESSAGE, email: rawEmail };
  }

  if (state !== "needs-password") {
    return { status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email: rawEmail };
  }

  const bucketKey = hashedEmailRateLimitKey(email, SETUP_RATE_LIMIT_PATH);
  if (!bucketKey) {
    return { status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email: rawEmail };
  }

  try {
    const decision = await rateLimitStorage.consume(bucketKey, SETUP_EMAIL_RATE_LIMIT);
    if (!decision.allowed) {
      return { status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email: rawEmail };
    }
  } catch (error) {
    logAuthFailure(error, env);
    return { status: "error", message: SETUP_REQUEST_UNAVAILABLE_MESSAGE, email: rawEmail };
  }

  const currentMs = now();
  const rawToken = createToken();
  const tokenHash = hashSetupToken(rawToken);
  const createdAt = new Date(currentMs);
  const expiresAt = new Date(currentMs + SETUP_TOKEN_TTL_SECONDS * 1000);

  try {
    await store.storeToken({ tokenHash, email, expiresAt, createdAt });
  } catch (error) {
    logAuthFailure(error, env);
    return { status: "error", message: SETUP_REQUEST_UNAVAILABLE_MESSAGE, email: rawEmail };
  }

  const send = async () => {
    try {
      await deliver({ email, link: buildFirstPasswordLink(origin, rawToken), env });
    } catch (error) {
      await store.deleteToken(tokenHash).catch(() => undefined);
      logAuthFailure(error, env);
    }
  };
  if (deps.defer) deps.defer(send);
  else await send();

  return { status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email: rawEmail };
}

export async function inspectFirstPasswordToken(
  rawToken: unknown,
  deps: { store?: FirstPasswordStore; now?: () => number } = {},
): Promise<"valid" | "invalid"> {
  if (!isPlausibleSetupToken(rawToken)) return "invalid";
  const store = deps.store ?? dbFirstPasswordStore();
  const now = deps.now ?? (() => Date.now());
  const usable = await store.isTokenUsable(hashSetupToken(rawToken), new Date(now()));
  return usable ? "valid" : "invalid";
}

export async function completeFirstPasswordSetup(
  input: { token: unknown; password: unknown; firstName: unknown; lastName: unknown },
  deps: CompleteFirstPasswordDeps,
): Promise<SetupCompleteOutcome> {
  const env = deps.env ?? process.env;
  if (!isPlausibleSetupToken(input.token)) {
    return { status: "invalid-token", message: SETUP_LINK_INVALID_MESSAGE };
  }

  const parsed = validateFirstPasswordInput({
    password: input.password,
    firstName: input.firstName,
    lastName: input.lastName,
  });
  if (!parsed.ok) {
    return {
      status: "invalid-input",
      errors: parsed.errors,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
    };
  }

  const store = deps.store ?? dbFirstPasswordStore();
  const hash = deps.hash ?? hashPassword;
  const now = deps.now ?? (() => Date.now());

  let passwordHash: string;
  try {
    passwordHash = await hash(parsed.password);
  } catch (error) {
    logAuthFailure(error, env);
    return {
      status: "error",
      message: SETUP_COMPLETE_UNAVAILABLE_MESSAGE,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
    };
  }

  let consumed: { ok: true; email: string; userId: string } | { ok: false; reason: "invalid-token" };
  try {
    consumed = await store.consumeAndCreateAccount({
      tokenHash: hashSetupToken(input.token),
      now: new Date(now()),
      passwordHash,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
    });
  } catch (error) {
    logAuthFailure(error, env);
    return {
      status: "error",
      message: SETUP_COMPLETE_UNAVAILABLE_MESSAGE,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
    };
  }

  if (!consumed.ok) {
    return { status: "invalid-token", message: SETUP_LINK_INVALID_MESSAGE };
  }

  try {
    const signedIn = await deps.signInNewMember(consumed.email, parsed.password);
    if (signedIn) {
      return { status: "completed", next: "/" };
    }
  } catch (error) {
    logAuthFailure(error, env);
  }

  return {
    status: "created-sign-in-required",
    message: SETUP_CREATED_SIGN_IN_MESSAGE,
  };
}

export function dbFirstPasswordStore(): FirstPasswordStore {
  return {
    async getMemberPasswordState(email: string): Promise<MemberPasswordState> {
      const db = getDb();
      const memberRows = await db
        .select({ active: members.active })
        .from(members)
        .where(eq(members.email, email))
        .limit(1);

      if (memberRows.length === 0) return "not-found";
      if (memberRows[0]?.active !== true) return "inactive";

      const credentialRows = await db
        .select({ id: account.id })
        .from(account)
        .innerJoin(user, eq(account.userId, user.id))
        .where(
          and(
            eq(user.email, email),
            eq(account.providerId, "credential"),
            isNotNull(account.password),
            sql`btrim(${account.password}) <> ''`,
          ),
        )
        .limit(1);

      return credentialRows.length > 0 ? "has-password" : "needs-password";
    },

    async storeToken(input) {
      const db = getDb();
      await db.insert(passwordSetupToken).values({
        tokenHash: input.tokenHash,
        email: input.email,
        expiresAt: input.expiresAt,
        usedAt: null,
        createdAt: input.createdAt,
      });

      const pruneBefore = new Date(input.createdAt.getTime() - TOKEN_PRUNE_AGE_MS);
      await db
        .delete(passwordSetupToken)
        .where(lt(passwordSetupToken.expiresAt, pruneBefore))
        .catch(() => undefined);
    },

    async deleteToken(tokenHash: string) {
      await getDb().delete(passwordSetupToken).where(eq(passwordSetupToken.tokenHash, tokenHash));
    },

    async isTokenUsable(tokenHash: string, now: Date): Promise<boolean> {
      const db = getDb();
      const rows = await db
        .select({ email: passwordSetupToken.email, active: members.active })
        .from(passwordSetupToken)
        .innerJoin(members, eq(passwordSetupToken.email, members.email))
        .where(
          and(
            eq(passwordSetupToken.tokenHash, tokenHash),
            isNull(passwordSetupToken.usedAt),
            gt(passwordSetupToken.expiresAt, now),
          ),
        )
        .limit(1);

      const row = rows[0];
      if (!row || row.active !== true) return false;

      const credentialRows = await db
        .select({ id: account.id })
        .from(account)
        .innerJoin(user, eq(account.userId, user.id))
        .where(
          and(
            eq(user.email, row.email),
            eq(account.providerId, "credential"),
            isNotNull(account.password),
            sql`btrim(${account.password}) <> ''`,
          ),
        )
        .limit(1);

      return credentialRows.length === 0;
    },

    async consumeAndCreateAccount(input) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const consumed = await tx
          .update(passwordSetupToken)
          .set({ usedAt: input.now })
          .where(
            and(
              eq(passwordSetupToken.tokenHash, input.tokenHash),
              isNull(passwordSetupToken.usedAt),
              gt(passwordSetupToken.expiresAt, input.now),
            ),
          )
          .returning({ email: passwordSetupToken.email });

        const email = consumed[0]?.email;
        if (!email) {
          return { ok: false as const, reason: "invalid-token" as const };
        }

        // Lock the member row to serialize concurrent setup submissions for the same email.
        const memberRows = await tx
          .select({ active: members.active })
          .from(members)
          .where(eq(members.email, email))
          .for("update")
          .limit(1);

        if (memberRows[0]?.active !== true) {
          return { ok: false as const, reason: "invalid-token" as const };
        }

        const existingUsers = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.email, email))
          .limit(1);

        const displayName = memberDisplayName(input.firstName, input.lastName);
        let userId: string;

        if (existingUsers.length > 0) {
          userId = existingUsers[0].id;
          const existingCredentials = await tx
            .select({
              id: account.id,
              hasPassword: sql<boolean>`${account.password} is not null and btrim(${account.password}) <> ''`,
            })
            .from(account)
            .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));

          if (existingCredentials.some((row) => row.hasPassword)) {
            await tx
              .update(passwordSetupToken)
              .set({ usedAt: input.now })
              .where(and(eq(passwordSetupToken.email, email), isNull(passwordSetupToken.usedAt)));
            return { ok: false as const, reason: "invalid-token" as const };
          }

          await tx
            .update(user)
            .set({
              firstName: input.firstName,
              lastName: input.lastName,
              name: displayName,
              emailVerified: true,
              updatedAt: input.now,
            })
            .where(eq(user.id, userId));

          if (existingCredentials.length > 0) {
            await tx
              .update(account)
              .set({ password: input.passwordHash, updatedAt: input.now })
              .where(eq(account.id, existingCredentials[0].id));
          } else {
            await tx.insert(account).values({
              id: randomUUID(),
              accountId: userId,
              providerId: "credential",
              userId,
              password: input.passwordHash,
              createdAt: input.now,
              updatedAt: input.now,
            });
          }
        } else {
          userId = randomUUID();
          await tx.insert(user).values({
            id: userId,
            email,
            firstName: input.firstName,
            lastName: input.lastName,
            name: displayName,
            emailVerified: true,
            image: null,
            createdAt: input.now,
            updatedAt: input.now,
          });
          await tx.insert(account).values({
            id: randomUUID(),
            accountId: userId,
            providerId: "credential",
            userId,
            password: input.passwordHash,
            createdAt: input.now,
            updatedAt: input.now,
          });
        }

        // Invalidate any other unused setup links issued earlier for this email.
        await tx
          .update(passwordSetupToken)
          .set({ usedAt: input.now })
          .where(and(eq(passwordSetupToken.email, email), isNull(passwordSetupToken.usedAt)));

        return { ok: true as const, email, userId };
      });
    },
  };
}

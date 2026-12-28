import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import {
  CLOSED_AUTH_PATHS,
  allowUserCreate,
  allowUserUpdate,
  assertServerOnlyAuthEnv,
  authSecurityOptions,
  requireAuthSecret,
  safeAuthLog,
  type AuthEnv,
} from "./auth-policy";
import {
  createEmailScopedRateLimitStorage,
  createPostgresRateLimitStorage,
  withSignInRateLimitEmail,
  type AuthRateLimitStorage,
} from "./auth-rate-limit";
import { getDb } from "./db/client";
import { authTables } from "./db/auth-schema";
import { dbMemberStore, namesForAccount, type MemberStore } from "./members";

export { asRecordKeeper, RecordKeeperRequiredError, requireRecordKeeper } from "./record-keeper";
export {
  AdminRequiredError,
  MemberRequiredError,
  ensureRecordKeeperMember,
  requireAdmin,
  requireMember,
} from "./members";

export type AuthDependencies = {
  database?: BetterAuthOptions["database"];
  memberStore?: Pick<MemberStore, "isActiveUser">;
  rateLimitStorage?: AuthRateLimitStorage;
};

let auth: ReturnType<typeof createAuth> | undefined;

export function getAuth(): ReturnType<typeof createAuth> {
  auth ??= createAuth();
  return auth;
}

export function createAuth(env: AuthEnv = process.env, deps: AuthDependencies = {}) {
  assertServerOnlyAuthEnv(env);
  const security = authSecurityOptions(env);
  const allowlisted = env.RECORD_KEEPER_EMAIL;
  const memberStore = deps.memberStore ?? dbMemberStore();
  const rateLimitStorage = createEmailScopedRateLimitStorage(
    deps.rateLimitStorage ?? createPostgresRateLimitStorage(),
  );

  const instance = betterAuth({
    secret: requireAuthSecret(env),
    baseURL: security.baseURL,
    basePath: security.basePath,
    database:
      deps.database ??
      drizzleAdapter(getDb(), {
        provider: "pg",
        schema: authTables,
      }),
    emailAndPassword: security.emailAndPassword,
    emailVerification: security.emailVerification,
    account: security.account,
    session: security.session,
    rateLimit: {
      ...security.rateLimit,
      customStorage: rateLimitStorage,
    },
    user: {
      ...security.user,
      additionalFields: {
        firstName: { type: "string", required: true, input: true },
        lastName: { type: "string", required: true, input: true },
      },
    },
    telemetry: { enabled: false },
    advanced: security.advanced,
    disabledPaths: [...CLOSED_AUTH_PATHS],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!allowUserCreate(user, allowlisted)) return false;
            const names = namesForAccount({
              firstName: "firstName" in user ? String(user.firstName ?? "") : "",
              lastName: "lastName" in user ? String(user.lastName ?? "") : "",
              name: typeof user.name === "string" ? user.name : "",
              email: typeof user.email === "string" ? user.email : "",
            });
            return {
              data: {
                ...user,
                firstName: names.firstName,
                lastName: names.lastName,
                name: names.name,
              },
            };
          },
        },
        update: {
          before: async (user) => {
            if (!allowUserUpdate(user, allowlisted)) return false;
            const firstName = "firstName" in user && typeof user.firstName === "string" ? user.firstName : null;
            const lastName = "lastName" in user && typeof user.lastName === "string" ? user.lastName : null;
            if (firstName === null || lastName === null) return undefined;
            const names = namesForAccount({ firstName, lastName });
            return {
              data: {
                ...user,
                firstName: names.firstName,
                lastName: names.lastName,
                name: names.name,
              },
            };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const active = await memberStore.isActiveUser(session.userId);
            if (!active) {
              throw new APIError("UNAUTHORIZED", {
                code: "INVALID_EMAIL_OR_PASSWORD",
                message: "Invalid email or password",
              });
            }
          },
        },
      },
      verification: {
        create: {
          // First-password links live in password_setup_token. No mailbox link goes through Better Auth.
          before: async () => false,
        },
      },
    },
    plugins: [nextCookies()],
    logger: {
      level: "error",
      log: (level, message, ...args) => {
        const line = safeAuthLog(message, args, env);
        if (level === "error") console.error(line);
        else if (level === "warn") console.warn(line);
        else console.info(line);
      },
    },
  });

  const baseHandler = instance.handler;
  instance.handler = (request: Request) => withSignInRateLimitEmail(request, () => baseHandler(request));
  return instance;
}

import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth } from "better-auth";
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
import { getDb } from "./db/client";
import { authTables } from "./db/auth-schema";
import { namesForAccount } from "./members";

export { asRecordKeeper, RecordKeeperRequiredError, requireRecordKeeper } from "./record-keeper";
export {
  AdminRequiredError,
  MemberRequiredError,
  ensureRecordKeeperMember,
  requireAdmin,
  requireMember,
} from "./members";

let auth: ReturnType<typeof createAuth> | undefined;

export function getAuth(): ReturnType<typeof createAuth> {
  auth ??= createAuth();
  return auth;
}

export function createAuth(env: AuthEnv = process.env) {
  assertServerOnlyAuthEnv(env);
  const security = authSecurityOptions(env);
  const allowlisted = env.RECORD_KEEPER_EMAIL;

  return betterAuth({
    secret: requireAuthSecret(env),
    baseURL: security.baseURL,
    basePath: security.basePath,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: authTables,
    }),
    emailAndPassword: security.emailAndPassword,
    emailVerification: security.emailVerification,
    account: security.account,
    session: security.session,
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
      verification: {
        create: {
          // No mailbox link exists until the setup and reset stories add theirs.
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
}

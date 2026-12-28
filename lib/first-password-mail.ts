import {
  FIRST_PASSWORD_SETUP_PATH,
  logAuthFailure,
  normalizeEmail,
  type AuthEnv,
} from "./auth-policy";

const RESEND_URL = "https://api.resend.com/emails";

export class FirstPasswordMailError extends Error {
  constructor() {
    super("The setup email could not be sent.");
    this.name = "FirstPasswordMailError";
  }
}

export function isResendConfigured(env: AuthEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM?.trim());
}

export function buildFirstPasswordLink(origin: string, rawToken: string): string {
  const token = rawToken.trim();
  if (!token) throw new FirstPasswordMailError();
  let url: URL;
  try {
    url = new URL(FIRST_PASSWORD_SETUP_PATH, origin);
  } catch {
    throw new FirstPasswordMailError();
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new FirstPasswordMailError();
  }
  url.searchParams.set("token", token);
  return url.toString();
}

function validateSetupLink(link: string): string {
  let parsed: URL;
  try {
    parsed = new URL(link);
  } catch {
    throw new FirstPasswordMailError();
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.pathname !== FIRST_PASSWORD_SETUP_PATH ||
    !parsed.searchParams.get("token")
  ) {
    throw new FirstPasswordMailError();
  }
  return parsed.toString();
}

export async function deliverFirstPasswordLink(input: {
  email: string;
  link: string;
  env?: AuthEnv;
  fetch?: typeof fetch;
}): Promise<void> {
  const env = input.env ?? process.env;
  const email = normalizeEmail(input.email);
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim();
  if (!email || !apiKey || !from) {
    throw new FirstPasswordMailError();
  }

  const verifiedLink = validateSetupLink(input.link);
  const send = input.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Set your Paperback Riders password",
        text: [
          "Set your password for Paperback Riders.",
          "",
          verifiedLink,
          "",
          "This link works once and expires in one hour. If you did not ask for it, you can ignore this email.",
        ].join("\n"),
      }),
    });
  } catch (error) {
    logAuthFailure(error, env);
    throw new FirstPasswordMailError();
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    logAuthFailure(new Error(`Resend status ${response.status}`), env);
    throw new FirstPasswordMailError();
  }
}

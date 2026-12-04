import { getAuth } from "@/lib/auth";
import { isOpenAuthRoute, logAuthFailure } from "@/lib/auth-policy";
import { toNextJsHandler } from "better-auth/next-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Handler = ReturnType<typeof toNextJsHandler>;

let handler: Handler | undefined;

function authHandler(): Handler {
  handler ??= toNextJsHandler(getAuth());
  return handler;
}

function closed(): Response {
  return new Response("Not Found", { status: 404 });
}

function unavailable(): Response {
  return Response.json({ message: "Sign-in is unavailable." }, { status: 500 });
}

export async function GET(request: Request) {
  if (!isOpenAuthRoute("GET", request.url)) return closed();
  try {
    return await authHandler().GET(request);
  } catch (error) {
    logAuthFailure(error);
    return unavailable();
  }
}

export async function POST(request: Request) {
  if (!isOpenAuthRoute("POST", request.url)) return closed();
  try {
    return await authHandler().POST(request);
  } catch (error) {
    logAuthFailure(error);
    return unavailable();
  }
}

/**
 * Node boot path: ensure the record keeper has a members row when missing.
 * Does not reactivate a removed address. Edge runtime skips this.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { ensureRecordKeeperMember } = await import("./lib/members");
  const { logAuthFailure } = await import("./lib/auth-policy");

  try {
    await ensureRecordKeeperMember();
  } catch (error) {
    logAuthFailure(error);
  }
}

"use client";

import { useActionState } from "react";
import type { SetupRequestState } from "@/lib/first-password";
import { requestSetupLinkAction } from "./actions";

const initialState: SetupRequestState = { status: "idle" };

/** Same answer for every address. The server decides whether mail goes out. */
export function SetupRequestForm() {
  const [state, action, pending] = useActionState(requestSetupLinkAction, initialState);

  return (
    <form className="edit-form login-form setup-request-form" action={action}>
      <h3 className="login-subheading">First time here?</h3>
      <p className="hint">Get a link at your email to set your password.</p>
      <label htmlFor="setup-email">Email</label>
      <input
        id="setup-email"
        name="email"
        type="email"
        defaultValue={state.email ?? ""}
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      {state.status === "sent" ? <p role="status">{state.message}</p> : null}
      {state.status === "invalid" || state.status === "error" ? (
        <p className="login-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "Sending..." : "Email me a setup link"}
      </button>
    </form>
  );
}

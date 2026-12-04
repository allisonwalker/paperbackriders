"use client";

import { useActionState } from "react";
import { signInWithPasswordAction } from "./actions";
import type { LoginFormState } from "./sign-in";

const initialState: LoginFormState = { status: "idle" };

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInWithPasswordAction, initialState);

  return (
    <form className="edit-form login-form" action={action}>
      <input type="hidden" name="next" value={next} />
      <label htmlFor="login-email">Email</label>
      <input
        id="login-email"
        name="email"
        type="email"
        defaultValue={state.email ?? ""}
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <label htmlFor="login-password">Password</label>
      <input
        id="login-password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      {state.message ? (
        <p className="login-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" disabled={pending}>
        {pending ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}

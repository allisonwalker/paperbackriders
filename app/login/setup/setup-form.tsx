"use client";

import Link from "next/link";
import { useActionState } from "react";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth-policy";
import type { SetupFormState } from "@/lib/first-password";
import { completeSetupAction } from "../actions";

const initialState: SetupFormState = { status: "idle" };

export function SetupForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(completeSetupAction, initialState);

  if (state.status === "invalid-token" || state.status === "created-sign-in-required") {
    return (
      <div className="login-form">
        <p className={state.status === "invalid-token" ? "login-error" : undefined} role="alert">
          {state.message}
        </p>
        <p>
          <Link href="/login">Go to the login page</Link>
        </p>
      </div>
    );
  }

  const errors = state.status === "invalid-input" ? (state.errors ?? {}) : {};

  return (
    <form className="edit-form login-form" action={action}>
      <input type="hidden" name="token" value={token} />
      <label htmlFor="setup-password">Password</label>
      <input
        id="setup-password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        aria-describedby={errors.password ? "setup-password-error setup-password-hint" : "setup-password-hint"}
        required
      />
      <p id="setup-password-hint" className="hint">
        At least {MIN_PASSWORD_LENGTH} characters.
      </p>
      <FieldError id="setup-password-error" message={errors.password} />
      <label htmlFor="setup-first-name">First name</label>
      <input
        id="setup-first-name"
        name="firstName"
        defaultValue={state.firstName ?? ""}
        autoComplete="given-name"
        aria-describedby={errors.firstName ? "setup-first-name-error" : undefined}
        required
      />
      <FieldError id="setup-first-name-error" message={errors.firstName} />
      <label htmlFor="setup-last-name">Last name</label>
      <input
        id="setup-last-name"
        name="lastName"
        defaultValue={state.lastName ?? ""}
        autoComplete="family-name"
        aria-describedby={errors.lastName ? "setup-last-name-error" : undefined}
        required
      />
      <FieldError id="setup-last-name-error" message={errors.lastName} />
      {state.status === "error" ? (
        <p className="login-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Set password"}
      </button>
    </form>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error">
      {message}
    </p>
  );
}

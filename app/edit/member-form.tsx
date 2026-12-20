"use client";

import { useActionState } from "react";
import type { MemberRow } from "@/lib/member-records";
import {
  addMemberAction,
  deactivateMemberAction,
  type AddMemberFormState,
  type DeactivateMemberFormState,
} from "./member-actions";

const addIdle: AddMemberFormState = { status: "idle" };
const deactivateIdle: DeactivateMemberFormState = { status: "idle" };

export function MemberListSection({
  members,
  adminEmail,
  notice,
}: {
  members: MemberRow[] | "error";
  adminEmail: string;
  notice: "saved" | "removed" | null;
}) {
  return (
    <div className="editor-pick">
      <h3 className="edit-heading">Members</h3>
      <p className="edit-note">
        Addresses on this list may request a first password and sign in. Removing an address locks that person out
        the next time they open the site. Re-adding the same address restores their account and history. Adding a
        different address creates a new member and does not change or move an existing account.
      </p>
      {notice === "saved" ? <p role="status">Email saved on the list.</p> : null}
      {notice === "removed" ? <p role="status">Email marked inactive.</p> : null}
      {members === "error" ? (
        <p role="alert">The email list could not be loaded.</p>
      ) : (
        <MemberRows members={members} adminEmail={adminEmail} />
      )}
      <AddMemberForm />
    </div>
  );
}

function MemberRows({ members, adminEmail }: { members: MemberRow[]; adminEmail: string }) {
  if (members.length === 0) {
    return <p>No emails are on the list yet.</p>;
  }

  return (
    <ul className="member-list" aria-label="Club emails">
      {members.map((member) => (
        <li key={member.email}>
          <div className="member-row">
            <span className="member-email">{member.email}</span>
            <span className="member-status">{member.active ? "Active" : "Inactive"}</span>
            {member.active && member.email !== adminEmail ? (
              <DeactivateMemberForm email={member.email} />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function AddMemberForm() {
  const [state, action, pending] = useActionState(addMemberAction, addIdle);

  return (
    <form className="edit-form member-form" action={action} autoComplete="off">
      <h4 className="venue-heading">Add an email</h4>
      {state.status === "invalid" || state.status === "forbidden" || state.status === "error" ? (
        <p role="alert">{state.message}</p>
      ) : null}
      <label htmlFor="member-email">Email</label>
      <input
        id="member-email"
        name="email"
        type="email"
        required
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Add email"}
      </button>
    </form>
  );
}

function DeactivateMemberForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState(deactivateMemberAction, deactivateIdle);

  return (
    <form className="member-deactivate" action={action}>
      <input type="hidden" name="email" value={email} />
      {state.status === "refused" ||
      state.status === "missing" ||
      state.status === "invalid" ||
      state.status === "forbidden" ||
      state.status === "error" ? (
        <p role="alert">{state.message}</p>
      ) : null}
      <button type="submit" className="danger" disabled={pending}>
        {pending ? "Removing..." : "Remove"}
      </button>
    </form>
  );
}

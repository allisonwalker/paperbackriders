import Link from "next/link";
import { SETUP_LINK_INVALID_MESSAGE, SETUP_REQUEST_UNAVAILABLE_MESSAGE } from "@/lib/first-password";
import { SetupForm } from "./setup-form";

const MARK_SRC = "/paperback-riders-mark.jpg";

export type SetupLinkState = { status: "valid"; token: string } | { status: "invalid" } | { status: "unavailable" };

/** Signed-out first-password page. No nav and no club data. */
export function SetupPage({ link }: { link: SetupLinkState }) {
  return (
    <>
      <header className="brand">
        <div className="logo">
          {/* The mark is a local illustration. A plain img does not send it through the optimizer. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={MARK_SRC} alt="" />
          <h1>
            Paperback
            <br /> Riders
          </h1>
        </div>
      </header>
      <main>
        <section className="login-panel" aria-label="Set your password">
          <h2 className="login-heading">Set your password.</h2>
          {link.status === "valid" ? (
            <SetupForm token={link.token} />
          ) : (
            <div className="login-form">
              <p className="login-error" role="alert">
                {link.status === "invalid" ? SETUP_LINK_INVALID_MESSAGE : SETUP_REQUEST_UNAVAILABLE_MESSAGE}
              </p>
              <p>
                <Link href="/login">Go to the login page</Link> to ask for a new link.
              </p>
            </div>
          )}
        </section>
      </main>
    </>
  );
}

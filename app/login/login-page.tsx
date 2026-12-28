import { LoginForm } from "./login-form";
import { SetupRequestForm } from "./setup-request-form";
import { SIGN_IN_UNAVAILABLE_MESSAGE } from "./sign-in";

const MARK_SRC = "/paperback-riders-mark.jpg";

/** Signed-out front door. No nav and no club data. */
export function LoginPage({ next = "/", unavailable = false }: { next?: string; unavailable?: boolean }) {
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
        <section className="login-panel" aria-label="Sign in">
          <h2 className="login-heading">Riders log in here.</h2>
          {unavailable ? (
            <p className="login-error" role="alert">
              {SIGN_IN_UNAVAILABLE_MESSAGE}
            </p>
          ) : (
            <>
              <LoginForm next={next} />
              <SetupRequestForm />
            </>
          )}
        </section>
      </main>
    </>
  );
}

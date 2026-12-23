import { useState } from "react";
import type { AccountState } from "../../../shared/types";

interface Props {
  state: AccountState | null;
  /** Resolves to an error message, or null once signed in. */
  onSignIn(email: string, password: string, create: boolean): Promise<string | null>;
  onSignOut(): void;
}

export function AccountSection({ state, onSignIn, onSignOut }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!state) {
    return (
      <div className="field">
        <span>Account</span>
        <small>Checking…</small>
      </div>
    );
  }

  if (state.signedIn) {
    const { account } = state;
    return (
      <div className="field account">
        <span>Account</span>
        <div className="row">
          <strong className="email">{account?.email ?? "Signed in"}</strong>
          {account && <span className="plan">{account.planLabel}</span>}
          <button onClick={onSignOut}>Sign out</button>
        </div>
        {account ? (
          <dl>
            <dt>Answers today</dt>
            <dd>
              {account.usage.answers} of {account.limits.answers}
            </dd>
            <dt>Recaps today</dt>
            <dd>
              {account.usage.recaps} of {account.limits.recaps}
            </dd>
            <dt>Transcription today</dt>
            <dd>
              {account.usage.sttMinutes} of {account.limits.sttMinutes} min
            </dd>
          </dl>
        ) : (
          <small className="error">{state.error}</small>
        )}
      </div>
    );
  }

  const submit = async (create: boolean) => {
    setBusy(true);
    setError(await onSignIn(email.trim(), password, create));
    setBusy(false);
  };

  return (
    <form
      className="field account"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <span>Account</span>
      <small>Sign in to use the InterviewAssistance server, with no API keys on this PC.</small>
      <input
        type="email"
        placeholder="Email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        type="password"
        placeholder="Password (at least 8 characters)"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && <small className="error">{error}</small>}
      <div className="row">
        <button className="primary" type="submit" data-action="sign-in" disabled={busy || !email || !password}>
          Sign in
        </button>
        <button type="button" data-action="create-account" disabled={busy || !email || !password} onClick={() => void submit(true)}>
          Create account
        </button>
      </div>
      <small>Server: {state.server}</small>
    </form>
  );
}

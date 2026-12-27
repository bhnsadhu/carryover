"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useActionState, useEffect, useId, useRef, useState } from "react";
import type { SourceView } from "../../ui/types.ts";
import {
  type ActionResult,
  checkNowAction,
  connectLinkAction,
  deleteAccountAction,
  disconnectAction,
  pauseAction,
  recreateAction,
  resumeAction,
  saveSettingsAction,
} from "./actions.ts";

type Action = (previous: ActionResult, form: FormData) => Promise<ActionResult>;

const START: ActionResult = { error: null };

/** Keeps an open dashboard current: quickly while something is being copied, slowly otherwise, and not at all in a hidden tab. */
export function LiveRefresh({ isBusy }: { isBusy: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && router.refresh();
    const timer = setInterval(look, isBusy ? 2_000 : 60_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router, isBusy]);
  return null;
}

function Problem({ children }: { children: string | null }) {
  return (
    <p className="form-problem" role="alert">
      {children}
    </p>
  );
}

/** The way out of a browser inside another app. The address is on the page too, in case copying is blocked. */
export function CopyAddress({ address }: { address: string }) {
  const [isCopied, setCopied] = useState(false);
  return (
    <button type="button" className="btn btn-primary" onClick={() => void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => {})}>
      {isCopied ? "Copied" : "Copy the address"}
    </button>
  );
}

interface ActionButtonProps {
  action: Action;
  source?: string;
  className?: string;
  busyLabel: string;
  isBusy?: boolean;
  children: ReactNode;
}

/** One button that does one thing, with its error beside it. */
function ActionButton({ action, source, className = "btn", busyLabel, isBusy = false, children }: ActionButtonProps) {
  const [result, run, isPending] = useActionState(action, START);
  const waiting = isPending || isBusy;
  return (
    <form action={run}>
      {source && <input type="hidden" name="source" value={source} />}
      <button className={className} disabled={waiting}>
        {waiting ? busyLabel : children}
      </button>
      {result.error && <Problem>{result.error}</Problem>}
    </form>
  );
}

export function CheckNow({ isBusy }: { isBusy: boolean }) {
  return (
    <ActionButton action={checkNowAction} className="btn btn-primary" busyLabel="Checking" isBusy={isBusy}>
      Check now
    </ActionButton>
  );
}

export function LinkForm({ replaces }: { replaces?: string }) {
  const [result, run, isPending] = useActionState(connectLinkAction, START);
  // React empties a form once its action is done. Held here, a link with a mistake in it stays put.
  const [link, setLink] = useState("");
  const id = useId();
  return (
    <form action={run} className="link-form">
      <label htmlFor={id}>ICS link from Outlook</label>
      <div className="link-field">
        <input
          id={id}
          name="link"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          required
          value={link}
          onChange={(event) => setLink(event.target.value)}
          aria-describedby={`${id}-note`}
          aria-invalid={result.error ? true : undefined}
        />
        {replaces && <input type="hidden" name="replaces" value={replaces} />}
        <button className="btn btn-primary" disabled={isPending}>
          {isPending ? "Reading it" : replaces ? "Use this link" : "Start copying"}
        </button>
      </div>
      {result.error && <Problem>{result.error}</Problem>}
      <p id={`${id}-note`} className="soft">
        Anyone who has this link can read your calendar, so Carryover stores it encrypted and never shows it again.
      </p>
    </form>
  );
}

export function SourceSettings({ source, email }: { source: SourceView; email: string }) {
  const [result, run, isPending] = useActionState(saveSettingsAction, START);
  const id = useId();
  const saveOnChange = (event: { currentTarget: { form: HTMLFormElement | null } }) => event.currentTarget.form?.requestSubmit();
  if (source.kind === "microsoft" && !source.spotsDuplicates) return null;

  return (
    <form action={run} className="settings" aria-busy={isPending}>
      <input type="hidden" name="source" value={source.id} />
      {source.kind === "microsoft" ? (
        <div className="setting">
          <div>
            <label htmlFor={id}>Leave out invites Google already has</label>
            <p className="soft" id={`${id}-note`}>
              Skips an event when {email} is on its guest list.
            </p>
          </div>
          {/* Browsers leave unchecked boxes out of a form, so a plain field says the setting was there. */}
          <input type="hidden" name="duplicates" value={source.skipDuplicates ? "copy" : "skip"} />
          <button id={id} className="switch" role="switch" aria-checked={source.skipDuplicates} aria-describedby={`${id}-note`} disabled={isPending}>
            <span className="sr-only">{source.skipDuplicates ? "On" : "Off"}</span>
          </button>
        </div>
      ) : (
        <div className="setting">
          <div>
            <label htmlFor={id}>Remind me</label>
            <p className="soft" id={`${id}-note`}>
              A calendar link leaves reminders out, so this goes for every event.
            </p>
          </div>
          <select id={id} name="reminder" defaultValue={source.fallbackReminder ?? "none"} onChange={saveOnChange} aria-describedby={`${id}-note`} disabled={isPending}>
            <option value="none">Never</option>
            <option value="0">At the start</option>
            <option value="5">5 minutes before</option>
            <option value="10">10 minutes before</option>
            <option value="15">15 minutes before</option>
            <option value="30">30 minutes before</option>
            <option value="60">1 hour before</option>
            <option value="1440">1 day before</option>
          </select>
        </div>
      )}
      {result.error && <Problem>{result.error}</Problem>}
    </form>
  );
}

export function SourceButtons({ source }: { source: SourceView }) {
  const isBroken = source.health === "outlook" || source.health === "calendar";
  return (
    <div className="source-buttons">
      {source.health === "outlook" && source.kind === "microsoft" && (
        <a className="btn btn-primary" href="/api/microsoft/start">
          Sign in to Outlook
        </a>
      )}
      {source.health === "outlook" && source.kind === "link" && <LinkForm replaces={source.id} />}
      {source.health === "calendar" && (
        <ActionButton action={recreateAction} source={source.id} className="btn btn-primary" busyLabel="Making it">
          Make a new calendar
        </ActionButton>
      )}
      {source.health === "paused" && (
        <ActionButton action={resumeAction} source={source.id} className="btn btn-primary" busyLabel="Resuming">
          Resume
        </ActionButton>
      )}
      {!isBroken && source.health !== "paused" && (
        <ActionButton action={pauseAction} source={source.id} busyLabel="Pausing">
          Pause
        </ActionButton>
      )}
      <Goodbye
        action={disconnectAction}
        source={source.id}
        opener="Disconnect"
        title={`Disconnect ${source.label}?`}
        explanation="Carryover stops reading this Outlook calendar. What should happen to the copies on Google?"
        busyLabel="Disconnecting"
      />
    </div>
  );
}

export function DeleteAccount() {
  return (
    <Goodbye
      action={deleteAccountAction}
      opener="Delete account"
      title="Delete your account?"
      explanation="This stops all syncing and erases everything Carryover stored about you. It can’t be undone. What should happen to the copies on Google?"
      busyLabel="Deleting"
    />
  );
}

interface GoodbyeProps {
  action: Action;
  source?: string;
  opener: string;
  title: string;
  explanation: string;
  busyLabel: string;
}

/** Both ways of leaving ask the same question: do the copies stay or go? */
function Goodbye({ action, source, opener, title, explanation, busyLabel }: GoodbyeProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, run, isPending] = useActionState(action, START);
  const id = useId();
  return (
    <>
      <button type="button" className="btn btn-quiet btn-danger" onClick={() => dialog.current?.showModal()}>
        {opener}
      </button>
      <dialog ref={dialog} aria-labelledby={id}>
        <form action={run}>
          <h2 id={id}>{title}</h2>
          <p>{explanation}</p>
          {source && <input type="hidden" name="source" value={source} />}
          <div className="dialog-buttons">
            <button className="btn btn-primary" name="copies" value="keep" disabled={isPending}>
              {isPending ? busyLabel : "Keep the copies"}
            </button>
            <button className="btn btn-danger" name="copies" value="delete" disabled={isPending}>
              Delete the copies
            </button>
            <button className="btn btn-quiet" type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
          {result.error && <Problem>{result.error}</Problem>}
        </form>
      </dialog>
    </>
  );
}

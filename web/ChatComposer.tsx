// Shared composer box used by open chats (main and side chat), the Inbox starter, and New chat.
import type { ClipboardEventHandler, FocusEventHandler, KeyboardEventHandler, ReactNode, Ref } from "react";
import { Textarea } from "./components/ui/textarea.tsx";

export function ChatComposer(props: {
  /** Wrap in `.chat-foot > .chat-foot-main` (open chat and Inbox starter). */
  framed?: boolean;
  /** Optional content rendered inside `.chat-foot-main` right above `.composer` (e.g. the task step strip). */
  before?: ReactNode;
  /** Optional content rendered inside `.chat-foot-main` right after `.composer` (e.g. hidden file input or closed stub). */
  after?: ReactNode;
  /** Extra classes on `.composer` (e.g. `big`, `incognito`, `voicing`, `can-send`). */
  className?: string;
  /** Ref for the outer `.composer` element (popover framing in New chat). */
  composerRef?: Ref<HTMLDivElement>;
  /** Ref for the `<textarea>`. */
  textareaRef?: Ref<HTMLTextAreaElement>;
  textareaClassName?: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
  onPaste?: ClipboardEventHandler<HTMLTextAreaElement>;
  onFocus?: FocusEventHandler<HTMLTextAreaElement>;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  rows: number;
  /** Content above the textarea inside `.composer` (quote preview, slash menu, folder picker, chips). */
  top?: ReactNode;
  /** Content below the textarea inside `.composer` (live dictation, ref chips, attachment chips, voice error). */
  afterText?: ReactNode;
  /** Left side of `.composer-bar` (attach, camera, model/folder controls). */
  left?: ReactNode;
  /** Right side of `.composer-bar` (voice/dictation controls, stop/send button). */
  right?: ReactNode;
  leftClassName?: string;
  rightClassName?: string;
}) {
  const box = (
    <div ref={props.composerRef} className={["composer", props.className].filter(Boolean).join(" ")}>
      {props.top}
      <Textarea
        bare
        ref={props.textareaRef}
        className={props.textareaClassName}
        autoFocus={props.autoFocus}
        disabled={props.disabled}
        onFocus={props.onFocus}
        onPaste={props.onPaste}
        value={props.value}
        placeholder={props.placeholder}
        rows={props.rows}
        onChange={props.onChange}
        onKeyDown={props.onKeyDown}
      />
      {props.afterText}
      <div className="composer-bar">
        <span className={props.leftClassName ?? "composer-meta"}>{props.left}</span>
        <span className={props.rightClassName ?? "composer-btns"}>{props.right}</span>
      </div>
    </div>
  );
  if (!props.framed) return box;
  return (
    <div className="chat-foot">
      <div className="chat-foot-main">
        {props.before}
        {box}
        {props.after}
      </div>
    </div>
  );
}

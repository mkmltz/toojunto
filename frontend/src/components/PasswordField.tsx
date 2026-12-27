import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";

type PasswordFieldProps = Omit<ComponentPropsWithoutRef<"input">, "type" | "id"> & {
  id: string;
  label: string;
};

export function PasswordField({ id, label, ...inputProps }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef<{
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | null>(null);

  useLayoutEffect(() => {
    const saved = selection.current;
    if (saved) input.current?.setSelectionRange(saved.start, saved.end, saved.direction);
    selection.current = null;
  }, [visible]);

  function toggle() {
    const field = input.current;
    if (field && field.selectionStart !== null && field.selectionEnd !== null) {
      selection.current = {
        start: field.selectionStart,
        end: field.selectionEnd,
        direction: field.selectionDirection ?? "none",
      };
    }
    setVisible((current) => !current);
  }

  return <>
    <label id={`${id}-label`} htmlFor={id}>{label}</label>
    <div className="password-field">
      <input {...inputProps} ref={input} id={id} type={visible ? "text" : "password"} />
      <button type="button" className="password-toggle" aria-controls={id}
        aria-describedby={`${id}-label`} aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
        onPointerDown={(event) => {
          if (event.button === 0 && document.activeElement === input.current) event.preventDefault();
        }}
        onClick={toggle}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          {visible ? <>
            <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
            <circle cx="12" cy="12" r="2.5" />
          </> : <>
            <path d="m3 3 18 18M10 6.2c.6-.1 1.3-.2 2-.2 6.4 0 10 6 10 6a15 15 0 0 1-2.6 3M6.2 7.8A16 16 0 0 0 2 12s3.6 6 10 6c1.5 0 2.8-.3 4-.8" />
          </>}
        </svg>
      </button>
    </div>
  </>;
}

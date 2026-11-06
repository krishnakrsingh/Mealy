import React, { useId } from "react";
import { clsx } from "clsx";
import { IconAlertCircle } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";

/**
 * The label + control + hint + error of a single form field.
 *
 * The error is announced to the screen readers through `aria-describedby` and
 * `aria-invalid`, so a form is usable without seeing the page.
 *
 * ```jsx
 * <FormField label="Name" required error={errors.name}>
 *   <input className="input input-bordered" value={name} onChange={â€¦} />
 * </FormField>
 * ```
 */
export function FormField({
  label,
  children,
  hint = null,
  error = null,
  required = false,
  htmlFor = null,
  className,
  labelClassName,
  childrenClassName,
}) {
  const generatedId = useId();
  const id = htmlFor || generatedId;
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;

  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={clsx("flex w-full flex-col", className)}>
      {label ? (
        <label
          htmlFor={id}
          className={clsx("mb-1.5 text-sm font-semibold text-foreground", labelClassName)}
        >
          {label}
          {required ? (
            <span className="ml-0.5 text-red-500" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <div className={clsx("w-full", childrenClassName)}>
        {typeof children === "function"
          ? children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })
          : children}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 flex items-center gap-1 text-xs text-red-500">
          <IconAlertCircle size={14} stroke={iconStroke} aria-hidden="true" />
          {error}
        </p>
      ) : null}

      {hint && !error ? (
        <p id={hintId} className="mt-1.5 text-xs text-restro-text">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A form with the layout of the application.
 *
 * ```jsx
 * <Form onSubmit={save} columns={2}>
 *   <FormField label="Name">â€¦</FormField>
 *   <FormField label="Email">â€¦</FormField>
 *   <FormActions />
 * </Form>
 * ```
 */
export function Form({
  onSubmit,
  children,
  columns = 1,
  className,
  footer = null,
  noValidate = true,
}) {
  const gridClass =
    columns === 2
      ? "grid grid-cols-1 gap-4 md:grid-cols-2"
      : columns === 3
        ? "grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
        : "grid grid-cols-1 gap-4";

  return (
    <form
      noValidate={noValidate}
      onSubmit={(event) => {
        event.preventDefault();
        if (onSubmit) onSubmit(event);
      }}
      className={className}
    >
      <div className={gridClass}>{children}</div>
      {footer ? <div className="mt-5 flex flex-wrap items-center justify-end gap-2">{footer}</div> : null}
    </form>
  );
}

/**
 * The buttons of a form.
 */
export function FormActions({ children, className }) {
  return <div className={clsx("flex flex-wrap items-center justify-end gap-2", className)}>{children}</div>;
}

/**
 * The primary button of the application.
 */
export function PrimaryButton({ children, className, type = "button", ...rest }) {
  return (
    <button
      type={type}
      {...rest}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-semibold text-white transition hover:bg-restro-green-button-hover active:scale-95 motion-reduce:active:scale-100 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green focus-visible:ring-offset-1",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * A secondary button of the application.
 */
export function SecondaryButton({ children, className, type = "button", ...rest }) {
  return (
    <button
      type={type}
      {...rest}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-xl border border-restro-border-green bg-background px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover active:scale-95 motion-reduce:active:scale-100 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green focus-visible:ring-offset-1",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * A destructive button of the application.
 */
export function DangerButton({ children, className, type = "button", ...rest }) {
  return (
    <button
      type={type}
      {...rest}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-xl bg-restro-bg-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600 active:scale-95 motion-reduce:active:scale-100 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1",
        className
      )}
    >
      {children}
    </button>
  );
}

export default Form;

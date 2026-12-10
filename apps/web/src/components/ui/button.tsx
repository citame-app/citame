import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentPropsWithRef } from "react";
import { cn } from "~/lib/cn";
import { Spinner } from "./icons";

/**
 * shadcn/ui button, on Citame's scale: every size keeps the 44px touch target and the
 * variants use Citame's colour roles. shadcn's names (`default`, `outline`, `destructive`)
 * are accepted too, so components added with `bun run ui:add` render the same buttons.
 */
export const buttonVariants = cva(
  "btn inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap select-none " +
    "transition-[background-color,color,box-shadow,transform,opacity] duration-150 " +
    "active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100 aria-disabled:opacity-60 " +
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "btn--primary bg-accent text-accent-fg shadow-sm hover:bg-accent-hover",
        secondary: "btn--secondary border border-line-strong bg-surface text-fg hover:bg-sunken",
        ghost: "btn--ghost text-accent-text hover:bg-accent-soft",
        danger: "btn--danger bg-danger-fg text-canvas shadow-sm hover:opacity-90",
        link: "btn--link text-accent-text underline-offset-4 hover:underline",
        default: "btn--primary bg-accent text-accent-fg shadow-sm hover:bg-accent-hover",
        outline: "btn--secondary border border-line-strong bg-surface text-fg hover:bg-sunken",
        destructive: "btn--danger bg-danger-fg text-canvas shadow-sm hover:opacity-90",
      },
      size: {
        md: "min-h-11 px-5 text-[0.95rem]",
        lg: "min-h-11 px-6 py-3.5 text-base",
        default: "min-h-11 px-5 text-[0.95rem]",
        sm: "min-h-11 px-4 text-sm",
        icon: "size-11 p-0",
      },
      fullWidth: { true: "w-full", false: "" },
    },
    defaultVariants: { variant: "primary", size: "md", fullWidth: false },
  },
);

type Variants = VariantProps<typeof buttonVariants>;
export type ButtonVariant = NonNullable<Variants["variant"]>;
export type ButtonSize = NonNullable<Variants["size"]>;

/** The button look for links and other elements that act like buttons. */
export function buttonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
} = {}): string {
  return cn(buttonVariants({ variant, size, fullWidth }));
}

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
}

export function Button({
  variant,
  size,
  loading = false,
  fullWidth,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      data-slot="button"
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

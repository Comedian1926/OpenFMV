'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/app/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d97757]/40 focus-visible:ring-offset-0 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-[#c96442] text-[#faf9f5] shadow-sm hover:bg-[#d97757]',
        destructive: 'bg-red-500/90 text-white shadow-sm hover:bg-red-500',
        outline: 'border border-white/[0.09] bg-[#171719] text-openfmv-sub shadow-sm hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-white',
        secondary: 'bg-[#222227] text-openfmv-text shadow-sm hover:bg-[#2a2a30]',
        ghost: 'text-openfmv-sub hover:bg-white/[0.06] hover:text-white',
        link: 'text-[#d97757] underline-offset-4 hover:underline',
        glass: 'border border-white/[0.09] bg-white/[0.04] text-openfmv-sub hover:border-[#d97757]/50 hover:bg-white/[0.08] hover:text-white',
        icon: 'text-openfmv-sub hover:bg-white/[0.07] hover:text-white',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-[8px] px-3.5 text-xs font-medium',
        lg: 'h-10 px-6',
        icon: 'h-9 w-9',
        compactIcon: 'h-8 w-8 rounded-[7px]',
        pill: 'h-8 rounded-full px-3.5 text-xs',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  }
);
Button.displayName = 'Button';

export { Button, buttonVariants };

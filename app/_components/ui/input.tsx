'use client';

import * as React from 'react';

import { cn } from '@/app/lib/utils';

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        'flex h-9 w-full rounded-[8px] border border-white/[0.09] bg-[#151514] px-3 py-1.5 text-sm text-openfmv-text transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-openfmv-muted focus-visible:border-[#d97757]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d97757]/20 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      ref={ref}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export { Input };

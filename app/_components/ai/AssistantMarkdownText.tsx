'use client';

import React, { memo, useState } from 'react';

import {
  CodeHeaderProps,
  MarkdownTextPrimitive,
  memoizeMarkdownComponents,
} from '@assistant-ui/react-markdown';
import { Check, Copy } from 'lucide-react';
import remarkGfm from 'remark-gfm';

const CodeHeader: React.FC<CodeHeaderProps> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!code || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  return (
    <div className="flex items-center justify-between rounded-t-[10px] border border-b-0 border-white/[0.07] bg-[#1e1e1c] px-3 py-1.5 text-[11px] text-white/50">
      <span className="font-mono lowercase">{language || 'text'}</span>
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-white/55 transition hover:bg-white/[0.07] hover:text-white"
      >
        {copied ? <Check size={12} strokeWidth={2} className="text-emerald-300" /> : <Copy size={12} strokeWidth={1.75} />}
      </button>
    </div>
  );
};

const markdownComponents = memoizeMarkdownComponents({
  h1: ({ children, ...props }) => (
    <h1 className="mb-2 mt-3.5 text-[15px] font-semibold leading-snug text-[#f5f4ef] first:mt-0" {...props}>
      {children}
    </h1>
  ),
  h2: ({ children, ...props }) => (
    <h2 className="mb-1.5 mt-3 text-[14px] font-semibold leading-snug text-[#f5f4ef] first:mt-0" {...props}>
      {children}
    </h2>
  ),
  h3: ({ children, ...props }) => (
    <h3 className="mb-1 mt-2.5 text-[13.5px] font-semibold leading-snug text-[#f0efe9] first:mt-0" {...props}>
      {children}
    </h3>
  ),
  p: ({ children, ...props }) => (
    <p className="mb-2.5 text-[13.5px] leading-[1.68] text-[#ecebe6] last:mb-0" {...props}>
      {children}
    </p>
  ),
  a: ({ children, ...props }) => (
    <a
      target="_blank"
      rel="noreferrer"
      className="font-medium text-[#e79578] underline decoration-[#d97757]/45 underline-offset-2 transition hover:text-[#f3b59f]"
      {...props}
    >
      {children}
    </a>
  ),
  blockquote: ({ children, ...props }) => (
    <blockquote
      className="my-2 border-l-2 border-white/[0.16] pl-3 text-[13px] text-white/65"
      {...props}
    >
      {children}
    </blockquote>
  ),
  ul: ({ children, ...props }) => (
    <ul className="my-2 ml-4 list-disc space-y-1 text-[13.5px] leading-[1.68] text-[#ecebe6]" {...props}>
      {children}
    </ul>
  ),
  ol: ({ children, ...props }) => (
    <ol className="my-2 ml-4 list-decimal space-y-1 text-[13.5px] leading-[1.68] text-[#ecebe6]" {...props}>
      {children}
    </ol>
  ),
  li: ({ children, ...props }) => (
    <li className="pl-0.5" {...props}>
      {children}
    </li>
  ),
  hr: ({ ...props }) => <hr className="my-3.5 border-white/[0.07]" {...props} />,
  table: ({ children, ...props }) => (
    <div className="nodrag nowheel my-2.5 overflow-x-auto rounded-[10px] border border-white/[0.07]">
      <table className="w-full border-collapse text-left text-xs" {...props}>
        {children}
      </table>
    </div>
  ),
  th: ({ children, ...props }) => (
    <th
      className="border-b border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 font-semibold text-white/85"
      {...props}
    >
      {children}
    </th>
  ),
  td: ({ children, ...props }) => (
    <td className="border-b border-white/[0.05] px-2.5 py-1.5 text-white/75" {...props}>
      {children}
    </td>
  ),
  pre: ({ children, ...props }) => (
    <pre
      className="nodrag nowheel mb-2.5 overflow-x-auto rounded-b-[10px] border border-white/[0.07] bg-[#1a1a18] p-3 font-mono text-[12px] leading-5 text-[#e6e5e0]"
      {...props}
    >
      {children}
    </pre>
  ),
  code: ({ children, className, ...props }) => {
    const isCodeBlock = typeof className === 'string' && className.includes('language-');
    if (isCodeBlock) {
      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code
        className="rounded-[5px] bg-white/[0.07] px-1.5 py-0.5 font-mono text-[12px] text-[#f0d0c3]"
        {...props}
      >
        {children}
      </code>
    );
  },
  CodeHeader,
});

const AssistantMarkdownTextImpl: React.FC = () => {
  return (
    <MarkdownTextPrimitive
      remarkPlugins={[remarkGfm]}
      components={markdownComponents}
      smooth={false}
      className="w-full break-words text-[13.5px] leading-[1.68] text-[#ecebe6]"
    />
  );
};

export const AssistantMarkdownText = memo(AssistantMarkdownTextImpl);

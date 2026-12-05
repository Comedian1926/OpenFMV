export const getNodeCardClassName = (selected?: boolean) =>
  `w-[320px] rounded-[12px] border bg-[#1c1c20]/96 shadow-[0_16px_42px_rgba(0,0,0,0.42)] transition ${
    selected
      ? 'border-[#f08c3a]/70 ring-1 ring-[#f08c3a]/25'
      : 'border-white/[0.09] group-hover:border-white/[0.18]'
  }`;

export const nodeHeaderClassName = 'flex h-10 items-center gap-2 rounded-t-[12px] border-b border-white/[0.07] bg-[#222227]/90 px-3';

export const nodeHeaderIconClassName = 'grid h-6 w-6 shrink-0 place-items-center rounded-[6px] bg-white/[0.07] text-openfmv-sub';

export const nodeTitleClassName = 'min-w-0 flex-1 text-xs font-semibold text-white';

export const nodeTitleInputClassName = 'nodrag min-w-0 flex-1 bg-transparent text-xs font-semibold text-white outline-none placeholder:text-white/45';

export const nodeTypeBadgeClassName = 'rounded-[5px] border border-white/[0.06] bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-openfmv-sub';

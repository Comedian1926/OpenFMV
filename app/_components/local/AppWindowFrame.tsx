'use client';

import React, { createContext, PointerEvent, useContext, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

import EditorAiPanel from '@/app/_components/ai/EditorAiPanel';
import { peekPendingAiPrompt } from '@/app/_core/ai';
import { useProjectStore } from '@/app/_core/store';
import { stripLocaleFromPath } from '@/app/_utils/localePaths';
import AppNavigation from './AppNavigation';
import AppSettingsModal, { SettingsSection } from './AppSettingsModal';

export interface AppWindowActions {
  openSettings: (section?: SettingsSection) => void;
  openChat: () => void;
}

export const AppWindowActionsContext = createContext<AppWindowActions | null>(null);

export const useAppWindowActions = () => useContext(AppWindowActionsContext);

type ResizeDirection =
  | 'top'
  | 'right'
  | 'bottom'
  | 'left'
  | 'top-left'
  | 'top-right'
  | 'bottom-right'
  | 'bottom-left';

export default function AppWindowFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pathWithoutLocale = stripLocaleFromPath(pathname || '/');
  const isEditorRoute = pathWithoutLocale.startsWith('/editor') || pathWithoutLocale.startsWith('/nodes');

  const [showChat, setShowChat] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('coreEngine');
  const [chatFloating, setChatFloating] = useState(false);
  const [chatPosition, setChatPosition] = useState({ x: 620, y: 16 });
  const [chatSize, setChatSize] = useState({ width: 420, height: 760 });
  const wasEditorRouteRef = useRef(isEditorRoute);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const resizeStateRef = useRef<{
    pointerId: number;
    direction: ResizeDirection;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originWidth: number;
    originHeight: number;
  } | null>(null);

  useEffect(() => {
    if (!isEditorRoute) {
      if (useProjectStore.getState().readOnlyByAi) {
        useProjectStore.getState().setReadOnlyByAi(false);
      }
      if (wasEditorRouteRef.current && window.openfmv?.aiStopSession) {
        void window.openfmv.aiStopSession().catch((error) => {
          console.error('Failed to stop AI session when leaving editor route', error);
        });
      }
    } else if (peekPendingAiPrompt()) {
      setShowChat(true);
    }
    wasEditorRouteRef.current = isEditorRoute;
  }, [isEditorRoute]);

  const openSettings = (section: SettingsSection = 'coreEngine') => {
    setSettingsSection(section);
    setShowSettings(true);
  };

  const openChat = () => {
    setShowChat(true);
  };

  const windowActions: AppWindowActions = { openSettings, openChat };

  const toggleChat = () => {
    setShowChat((current) => !current);
  };

  const closeChat = () => {
    setShowChat(false);
    setChatFloating(false);
  };

  const toggleChatFloating = () => {
    setChatFloating((current) => !current);
  };

  const startChatDrag = (event: PointerEvent<HTMLElement>) => {
    if (!chatFloating || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-chat-resize-handle]')) return;
    if (!target.closest('[data-chat-drag-handle]') || target.closest('button')) return;
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: chatPosition.x,
      originY: chatPosition.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const startChatResize = (event: PointerEvent<HTMLElement>) => {
    if (!chatFloating || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const handle = target.closest('[data-chat-resize-handle]') as HTMLElement | null;
    const direction = handle?.dataset.chatResizeHandle as ResizeDirection | undefined;
    if (!direction) return;
    resizeStateRef.current = {
      pointerId: event.pointerId,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      originX: chatPosition.x,
      originY: chatPosition.y,
      originWidth: chatSize.width,
      originHeight: chatSize.height,
    };
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveChatDrag = (event: PointerEvent<HTMLElement>) => {
    const dragState = dragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    setChatPosition({
      x: Math.max(8, dragState.originX + event.clientX - dragState.startX),
      y: Math.max(8, dragState.originY + event.clientY - dragState.startY),
    });
  };

  const moveChatResize = (event: PointerEvent<HTMLElement>) => {
    const resizeState = resizeStateRef.current;
    if (!resizeState || resizeState.pointerId !== event.pointerId) return;
    const minWidth = 340;
    const minHeight = 520;
    const edgeInset = 8;
    const deltaX = event.clientX - resizeState.startX;
    const deltaY = event.clientY - resizeState.startY;
    const canResizeLeft = resizeState.direction.includes('left');
    const canResizeRight = resizeState.direction.includes('right');
    const canResizeTop = resizeState.direction.includes('top');
    const canResizeBottom = resizeState.direction.includes('bottom');
    let nextX = resizeState.originX;
    let nextY = resizeState.originY;
    let nextWidth = resizeState.originWidth;
    let nextHeight = resizeState.originHeight;

    if (canResizeRight) {
      nextWidth = resizeState.originWidth + deltaX;
    }
    if (canResizeLeft) {
      nextX = resizeState.originX + deltaX;
      nextWidth = resizeState.originWidth - deltaX;
      if (nextX < edgeInset) {
        nextWidth += nextX - edgeInset;
        nextX = edgeInset;
      }
    }
    if (canResizeBottom) {
      nextHeight = resizeState.originHeight + deltaY;
    }
    if (canResizeTop) {
      nextY = resizeState.originY + deltaY;
      nextHeight = resizeState.originHeight - deltaY;
      if (nextY < edgeInset) {
        nextHeight += nextY - edgeInset;
        nextY = edgeInset;
      }
    }

    nextWidth = Math.min(Math.max(minWidth, nextWidth), Math.max(minWidth, window.innerWidth - nextX - edgeInset));
    nextHeight = Math.min(Math.max(minHeight, nextHeight), Math.max(minHeight, window.innerHeight - nextY - edgeInset));
    if (canResizeLeft && nextWidth === minWidth) nextX = resizeState.originX + resizeState.originWidth - minWidth;
    if (canResizeTop && nextHeight === minHeight) nextY = resizeState.originY + resizeState.originHeight - minHeight;

    setChatPosition({ x: Math.max(edgeInset, nextX), y: Math.max(edgeInset, nextY) });
    setChatSize({ width: nextWidth, height: nextHeight });
  };

  const stopChatDrag = (event: PointerEvent<HTMLElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) {
      dragStateRef.current = null;
    }
    if (resizeStateRef.current?.pointerId === event.pointerId) {
      resizeStateRef.current = null;
    }
  };

  const chatResizeHandles = chatFloating ? (
    <>
      <div data-chat-resize-handle="top" className="absolute left-4 right-4 top-0 z-20 h-2 cursor-ns-resize" />
      <div data-chat-resize-handle="right" className="absolute bottom-4 right-0 top-4 z-20 w-2 cursor-ew-resize" />
      <div data-chat-resize-handle="bottom" className="absolute bottom-0 left-4 right-4 z-20 h-2 cursor-ns-resize" />
      <div data-chat-resize-handle="left" className="absolute bottom-4 left-0 top-4 z-20 w-2 cursor-ew-resize" />
      <div data-chat-resize-handle="top-left" className="absolute left-0 top-0 z-20 h-5 w-5 cursor-nwse-resize rounded-br-[10px]" />
      <div data-chat-resize-handle="top-right" className="absolute right-0 top-0 z-20 h-5 w-5 cursor-nesw-resize rounded-bl-[10px]" />
      <div data-chat-resize-handle="bottom-right" className="absolute bottom-0 right-0 z-20 h-5 w-5 cursor-nwse-resize rounded-tl-[10px] border-l border-t border-white/10 bg-white/[0.06]" />
      <div data-chat-resize-handle="bottom-left" className="absolute bottom-0 left-0 z-20 h-5 w-5 cursor-nesw-resize rounded-tr-[10px]" />
    </>
  ) : null;

  const renderChatDrawer = (isAssetStudio: boolean) => {
    if (!showChat) return null;
    const dockedClassName = isAssetStudio
      ? 'absolute right-0 top-[2.75rem] z-[130] h-[calc(100dvh-2.75rem)] w-[430px] max-w-[calc(100vw-1rem)] overflow-hidden border-l border-white/[0.08] bg-[#141413] shadow-none'
      : 'absolute right-0 top-0 z-[130] h-full w-[430px] max-w-[calc(100vw-1rem)] overflow-hidden border-l border-white/[0.08] bg-[#141413] shadow-none';
    const floatingClassName = isAssetStudio
      ? 'absolute z-[130] h-[760px] max-h-[calc(100dvh-3.75rem)] w-[420px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#141413] shadow-[0_24px_80px_rgba(0,0,0,0.42)]'
      : 'absolute z-[130] h-[760px] max-h-[calc(100%-1rem)] w-[420px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#141413] shadow-[0_24px_80px_rgba(0,0,0,0.42)]';

    return (
      <aside
        data-testid="app-ai-drawer"
        data-floating={String(chatFloating)}
        onPointerDown={startChatDrag}
        onPointerDownCapture={startChatResize}
        onPointerMove={moveChatDrag}
        onPointerMoveCapture={moveChatResize}
        onPointerUp={stopChatDrag}
        onPointerCancel={stopChatDrag}
        className={chatFloating ? floatingClassName : dockedClassName}
        style={chatFloating ? { left: chatPosition.x, top: chatPosition.y, width: chatSize.width, height: chatSize.height } : undefined}
      >
        <EditorAiPanel
          variant="drawer"
          floating={chatFloating}
          onToggleFloating={toggleChatFloating}
          onClose={closeChat}
          isOpen={showChat}
          allowSession={isEditorRoute}
        />
        {chatResizeHandles}
      </aside>
    );
  };

  const chatDockStyle = {
    '--openfmv-chat-dock-offset': showChat && !chatFloating ? '430px' : '0px',
  } as React.CSSProperties;

  if (pathWithoutLocale.startsWith('/asset-studio')) {
    return (
      <AppWindowActionsContext.Provider value={windowActions}>
        <div
          style={chatDockStyle}
          className="relative h-[100dvh] overflow-hidden bg-[#141413] text-openfmv-text"
        >
          <AppNavigation chatOpen={showChat} onOpenSettings={() => openSettings('coreEngine')} onToggleChat={toggleChat} />
          <div className="h-[calc(100dvh-2.75rem)] overflow-hidden">{children}</div>
          {showSettings && <AppSettingsModal initialSection={settingsSection} onClose={() => setShowSettings(false)} />}
          {renderChatDrawer(true)}
        </div>
      </AppWindowActionsContext.Provider>
    );
  }

  return (
    <AppWindowActionsContext.Provider value={windowActions}>
      <div
        style={chatDockStyle}
        className="h-[100dvh] overflow-hidden bg-[#141413] text-openfmv-text"
      >
        <AppNavigation chatOpen={showChat} onOpenSettings={() => openSettings('coreEngine')} onToggleChat={toggleChat} />
        <div className="relative h-[calc(100dvh-2.75rem)] overflow-hidden">
          {children}
          {showSettings && <AppSettingsModal initialSection={settingsSection} onClose={() => setShowSettings(false)} />}
          {renderChatDrawer(false)}
        </div>
      </div>
    </AppWindowActionsContext.Provider>
  );
}

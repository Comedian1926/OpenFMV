'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Loader2 } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/app/_components/ui/alert-dialog';
import { Button } from '@/app/_components/ui/button';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';

interface DeleteAssetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteAssetModal({
  isOpen,
  onClose,
  onConfirm,
}: DeleteAssetModalProps) {
  const t = useTranslations('assets.modal');
  const [isDeleting, setIsDeleting] = React.useState(false);

  const handleConfirm = async () => {
    setIsDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      console.error('Failed to delete asset', error);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-w-[420px] rounded-[14px] border border-white/[0.10] bg-[#1f1e1d] text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2.5 text-[15px] font-semibold text-white">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-red-500/12 text-red-400">
              <AlertTriangle className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
            </span>
            <span>{t('deleteTitle')}</span>
          </AlertDialogTitle>
          <AlertDialogDescription className="pt-1 text-xs leading-relaxed text-openfmv-sub">
            {t('deleteDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel
            onClick={onClose}
            disabled={isDeleting}
            className="h-8 rounded-[8px] border-white/[0.09] bg-[#191918] px-3.5 text-xs font-medium text-openfmv-sub hover:bg-white/[0.06] hover:text-white"
          >
            {t('cancel')}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="sm"
            onClick={handleConfirm}
            disabled={isDeleting}
            className="h-8 rounded-[8px] px-3.5 text-xs font-medium"
          >
            {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={ICON_STROKE_WIDTH} /> : null}
            {isDeleting ? t('deleting') : t('confirmDelete')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

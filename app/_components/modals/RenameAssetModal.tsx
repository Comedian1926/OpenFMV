'use client';

import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Edit3, Loader2 } from 'lucide-react';

import { Button } from '@/app/_components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/app/_components/ui/dialog';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { Input } from '@/app/_components/ui/input';
import { Label } from '@/app/_components/ui/label';

interface RenameAssetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (newName: string) => Promise<void>;
  currentName: string;
}

export function RenameAssetModal({
  isOpen,
  onClose,
  onConfirm,
  currentName,
}: RenameAssetModalProps) {
  const t = useTranslations('assets.modal');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [name, setName] = useState(currentName);

  React.useEffect(() => {
    setName(currentName);
  }, [currentName, isOpen]);

  const handleConfirm = async () => {
    if (!name.trim()) return;

    setIsSubmitting(true);
    try {
      await onConfirm(name);
      onClose();
    } catch (error) {
      console.error('Failed to rename asset', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') void handleConfirm();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[420px] rounded-[14px] border border-white/[0.10] bg-[#1c1c20] text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-[15px] font-semibold text-white">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-[#f08c3a]/12 text-[#f08c3a]">
              <Edit3 className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
            </span>
            <span>{t('renameTitle')}</span>
          </DialogTitle>
          <DialogDescription className="pt-1 text-xs leading-relaxed text-openfmv-muted">
            {t('renameDescription')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="asset-name" className="text-xs font-medium text-openfmv-sub">
            {t('assetName')}
          </Label>
          <Input
            id="asset-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('namePlaceholder')}
            className="h-9 rounded-[8px] border-white/[0.09] bg-[#141417] text-sm text-white placeholder:text-openfmv-muted"
            autoFocus
          />
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-8 rounded-[8px] border-white/[0.09] bg-[#171719] px-3.5 text-xs font-medium text-openfmv-sub hover:bg-white/[0.06] hover:text-white"
          >
            {t('cancel')}
          </Button>
          <Button
            size="sm"
            onClick={handleConfirm}
            disabled={isSubmitting || !name.trim()}
            className="h-8 rounded-[8px] bg-[#f08c3a] px-3.5 text-xs font-medium text-[#17100a] hover:bg-[#f59e52]"
          >
            {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={ICON_STROKE_WIDTH} /> : null}
            {isSubmitting ? t('saving') : t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import React from 'react';

import {
  ArrowLeft,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Layout,
  MousePointerClick,
  Music2,
  Play,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

export const ICON_STROKE_WIDTH = 1.75;

export const ICON_SIZE = {
  xs: 13,
  sm: 15,
  md: 17,
  lg: 20,
} as const;

export type IconSizeKey = keyof typeof ICON_SIZE;
export type AssetMediaType = 'image' | 'video' | 'audio' | 'text';

export const ASSET_TYPE_ICONS: Record<AssetMediaType, LucideIcon> = {
  image: ImageIcon,
  video: Film,
  audio: Music2,
  text: FileText,
};

export const getAssetTypeIcon = (type: AssetMediaType): LucideIcon => {
  return ASSET_TYPE_ICONS[type];
};

export interface AssetTypeIconProps extends LucideProps {
  type: AssetMediaType;
}

export const AssetTypeIcon = ({ type, strokeWidth = ICON_STROKE_WIDTH, ...props }: AssetTypeIconProps) => {
  if (type === 'image') return <ImageIcon strokeWidth={strokeWidth} {...props} />;
  if (type === 'video') return <Film strokeWidth={strokeWidth} {...props} />;
  if (type === 'audio') return <Music2 strokeWidth={strokeWidth} {...props} />;
  return <FileText strokeWidth={strokeWidth} {...props} />;
};

const createUnifiedIcon = (Icon: LucideIcon, displayName: string) => {
  const UnifiedIcon = ({ strokeWidth = ICON_STROKE_WIDTH, ...props }: LucideProps) => (
    <Icon strokeWidth={strokeWidth} {...props} />
  );
  UnifiedIcon.displayName = displayName;
  return UnifiedIcon;
};

export const AiSparklesIcon = createUnifiedIcon(Sparkles, 'AiSparklesIcon');
export const BlueprintIcon = createUnifiedIcon(GitBranch, 'BlueprintIcon');
export const TimelineModeIcon = createUnifiedIcon(Film, 'TimelineModeIcon');
export const InteractionIcon = createUnifiedIcon(MousePointerClick, 'InteractionIcon');
export const SettingsGearIcon = createUnifiedIcon(Settings, 'SettingsGearIcon');
export const SlidersIcon = createUnifiedIcon(SlidersHorizontal, 'SlidersIcon');
export const LayersIcon = createUnifiedIcon(Layers, 'LayersIcon');
export const ClapperboardIcon = createUnifiedIcon(Clapperboard, 'ClapperboardIcon');
export const ImageAssetIcon = createUnifiedIcon(ImageIcon, 'ImageAssetIcon');
export const VideoAssetIcon = createUnifiedIcon(Film, 'VideoAssetIcon');
export const AudioAssetIcon = createUnifiedIcon(Music2, 'AudioAssetIcon');
export const TextAssetIcon = createUnifiedIcon(FileText, 'TextAssetIcon');
export const StartNodeIcon = createUnifiedIcon(Play, 'StartNodeIcon');
export const EndNodeIcon = createUnifiedIcon(CheckCircle2, 'EndNodeIcon');
export const BackNavIcon = createUnifiedIcon(ArrowLeft, 'BackNavIcon');
export const WorkspaceNavIcon = createUnifiedIcon(Layout, 'WorkspaceNavIcon');
export const FolderLibraryIcon = createUnifiedIcon(FolderOpen, 'FolderLibraryIcon');
export const SearchFieldIcon = createUnifiedIcon(Search, 'SearchFieldIcon');
export const EditActionIcon = createUnifiedIcon(Edit3, 'EditActionIcon');
export const DeleteActionIcon = createUnifiedIcon(Trash2, 'DeleteActionIcon');
export const DuplicateActionIcon = createUnifiedIcon(Copy, 'DuplicateActionIcon');
export const ImportActionIcon = createUnifiedIcon(Upload, 'ImportActionIcon');
export const ExportActionIcon = createUnifiedIcon(Download, 'ExportActionIcon');

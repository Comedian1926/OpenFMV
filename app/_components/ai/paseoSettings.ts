import { PaseoDiscoveredProvider } from '@/app/_core/ai';

export const PASEO_SETTINGS_STORAGE_KEY = 'openfmv-paseo-settings-v2';
export const PASEO_SETTINGS_CHANGED_EVENT = 'openfmv:paseo-settings-changed';
export const DEFAULT_PASEO_DAEMON_URL = 'ws://127.0.0.1:6767/ws';

export interface PaseoSettings {
  paseoUrl: string;
  password?: string;
  provider: string;
}

export type DaemonConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected';

export interface SelectableModelOption {
  value: string;
  providerId: string;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  description?: string;
}

export const notifyPaseoSettingsChanged = () => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PASEO_SETTINGS_CHANGED_EVENT));
};

export const readStoredPaseoSettings = (): Partial<PaseoSettings> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PaseoSettings>;
    return {
      paseoUrl: typeof parsed.paseoUrl === 'string' ? parsed.paseoUrl.trim() : undefined,
      password: typeof parsed.password === 'string' ? parsed.password.trim() : undefined,
      provider: typeof parsed.provider === 'string' ? parsed.provider.trim() : undefined,
    };
  } catch {
    return {};
  }
};

export const writeStoredPaseoProvider = (providerValue: string, notify = true) => {
  if (typeof window === 'undefined') return;
  try {
    const existing = readStoredPaseoSettings();
    const next: PaseoSettings = {
      paseoUrl: existing.paseoUrl || DEFAULT_PASEO_DAEMON_URL,
      password: existing.password || '',
      provider: providerValue.trim() || 'auto',
    };
    window.localStorage.setItem(PASEO_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    if (notify) {
      notifyPaseoSettingsChanged();
    }
  } catch {
    // Ignore storage write failures
  }
};

export const buildSelectableModels = (providers: PaseoDiscoveredProvider[]): SelectableModelOption[] => {
  const options: SelectableModelOption[] = [];

  for (const provider of providers) {
    if (
      !provider.enabled ||
      provider.installed === false ||
      provider.status === 'unavailable' ||
      provider.status === 'error'
    ) {
      continue;
    }

    const additionalModels = provider.additionalModels ?? [];
    const additionalIdSet = new Set(additionalModels.map((model) => model.id));
    const mergedModels = [];
    const seen = new Set<string>();
    for (const model of [...provider.models, ...additionalModels]) {
      if (!model?.id || seen.has(model.id)) continue;
      seen.add(model.id);
      mergedModels.push(model);
    }

    if (mergedModels.length === 0) continue;

    const shownSet = new Set(provider.shownModels ?? []);
    const filteredModels = shownSet.size > 0
      ? mergedModels.filter((model) => shownSet.has(model.id) || additionalIdSet.has(model.id))
      : mergedModels;
    const effectiveModels = filteredModels.length > 0 ? filteredModels : mergedModels;

    for (const model of effectiveModels) {
      options.push({
        value: `${provider.id}/${model.id}`,
        providerId: provider.id,
        providerLabel: provider.label || provider.id,
        modelId: model.id,
        modelLabel: model.label || model.id,
        description: model.description,
      });
    }
  }

  return options;
};

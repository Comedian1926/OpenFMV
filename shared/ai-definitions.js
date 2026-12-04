const mediaProviderDefinitions = [
  { id: 'openai-image', name: 'OpenAI Image', types: ['image'], defaultBaseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-image-1' },
  { id: 'doubao-image', name: 'Volcengine / Doubao Image', types: ['image'], defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: 'doubao-seedream-4-0' },
  { id: 'doubao-video', name: 'Volcengine / Doubao Video', types: ['video'], defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: 'doubao-seedance-1-0-pro' },
  { id: 'google-imagen', name: 'Google Imagen', types: ['image'], defaultBaseUrl: 'https://generativelanguage.googleapis.com', defaultModel: 'imagen-4.0-generate-preview-06-06' },
  { id: 'google-veo', name: 'Google Veo', types: ['video'], defaultBaseUrl: 'https://generativelanguage.googleapis.com', defaultModel: 'veo-3.1-generate-preview' },
  { id: 'kling-video', name: 'Kling Video', types: ['video'], defaultBaseUrl: 'https://api.klingai.com', defaultModel: 'kling-v1-6' },
  { id: 'minimax-video', name: 'MiniMax Video', types: ['video'], defaultBaseUrl: 'https://api.minimax.io/v1', defaultModel: 'video-01' },
  { id: 'minimax-tts', name: 'MiniMax TTS', types: ['audio'], defaultBaseUrl: 'https://api.minimax.io/v1', defaultModel: 'speech-02-hd' },
  { id: 'elevenlabs-audio', name: 'ElevenLabs Audio', types: ['audio'], defaultBaseUrl: 'https://api.elevenlabs.io/v1', defaultModel: 'eleven_multilingual_v2' },
  { id: 'senseaudio', name: 'SenseAudio', types: ['audio'], defaultBaseUrl: '', defaultModel: 'senseaudio-small' },
];

const isRecord = (value) => typeof value === 'object' && value !== null;
const textValue = (value) => typeof value === 'string' ? value : '';

const getDefaultMediaProvidersConfig = () => ({
  mediaProviders: mediaProviderDefinitions.map((provider) => ({
    providerId: provider.id,
    apiKey: '',
    baseUrl: provider.defaultBaseUrl,
    model: provider.defaultModel,
  })),
});

const normalizeMediaProvidersConfig = (value) => {
  const defaults = getDefaultMediaProvidersConfig();
  if (!isRecord(value)) return defaults;
  const rawMediaProviders = Array.isArray(value.mediaProviders) ? value.mediaProviders.filter(isRecord) : [];

  return {
    mediaProviders: defaults.mediaProviders.map((fallback) => {
      const incoming = rawMediaProviders.find((item) => item.providerId === fallback.providerId);
      return {
        providerId: fallback.providerId,
        apiKey: textValue(incoming?.apiKey),
        baseUrl: textValue(incoming?.baseUrl) || fallback.baseUrl,
        model: textValue(incoming?.model) || fallback.model,
      };
    }),
  };
};

module.exports = {
  mediaProviderDefinitions,
  getDefaultMediaProvidersConfig,
  normalizeMediaProvidersConfig,
};

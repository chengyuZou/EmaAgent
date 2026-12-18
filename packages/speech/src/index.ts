export { SpeechGenerator } from './speech-generator.js';
export { SpeechRequestError, SpeechVoicePreviewError } from './errors.js';
export type { SpeechVoicePreviewErrorCode } from './errors.js';
export type { SpeechGeneration, StartTurnSpeechInput } from './speech-generator.js';
export { AudioOutputStore } from './store/audio-output-store.js';
export { AudioStore } from './store/audio-store.js';
export { AudioSegmentStore } from './store/audio-segment-store.js';
export type { AudioRead } from './store/audio-file-store.js';
export type { AudioSegment, SavedAudioSegment, CompletedAudioFile, SpeechAudioIdentity, AudioPlayback, AudioStatus, AudioSummary, AudioRecord } from './types.js';
export type { SpeechEvent, SpeechGenerationEvent, SpeechGenerationResult, AudioRecordEvent } from './events.js';
export { VoiceRegistrationCache } from './voice-registration-cache.js';
export type {
  SpeechVoicePreviewResult,
  VoicePreviewInput,
} from './voice-preview.js';

export type { CharacterTag, StageTextPart } from './types.js';

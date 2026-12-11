export type PostureMode = 'swayam' | 'samwad' | 'vyakhya';
export type LadderTier = 1 | 2;
export type AudioSourceKind = 'kshana' | 'sim' | 'upload' | 'backup';

/** Open-ended provider ID driven dynamically by Yantra Kosh catalog.json */
export type ModelFamily = string;

export type EffortTier = 'high' | 'medium' | 'low';

export interface KshanaIdentity {
  deviceId: string;
  firmwareVersion: string;
  flashTotalBytes: number;
  flashUsedBytes: number;
  clipCount: number;
}

export interface KshanaClipMeta {
  clipId: string;
  posture: PostureMode;
  durationMs: number;
  sizeBytes: number;
  sha256: string;
}

export interface PairedKshanaDevice {
  deviceId: string;
  pairSecret: string;
  pairedAtIso: string;
  label?: string;
}

export interface AudioRecordItem {
  id: string;
  title: string;
  sourceKind: AudioSourceKind;
  posture: PostureMode;
  createdAtIso: string;
  mimeType: string;
  sizeBytes: number;
  /** Relative path in Capacitor Filesystem (Directory.Data) when saved natively */
  storagePath?: string;
  /** Cloud file ID (Google Drive / OneDrive) for reliable deletion & pruning */
  cloudFileId?: string;
  /** Uploaded filename inside the cloud Workspace folder (e.g. tape-aud_123.wav) */
  cloudFileName?: string;
  /** Runtime-only playback URL (never persisted as huge Base64 in Preferences) */
  dataUrlOrBlobUrl?: string;
  transcriptHint?: string;
}

export interface PdfSourceItem {
  id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  extractedText: string;
  addedAtIso: string;
}

export interface ArtifactModelMeta {
  requestedModelId?: string;
  /** Actual resolved model ID reported by provider response.model or streaming chunk.model */
  resolvedModel?: string;
  isOpenRouter?: boolean;
  /** Formatted pill/LCD display label, e.g. "<resolved-model> (OR)" on OpenRouter calls */
  modelDisplayLabel?: string;
}

export interface ShrutiArtifact extends ArtifactModelMeta {
  id: string;
  audioId: string;
  tier: LadderTier;
  engineUsed: string;
  languageHint: string;
  transcript: string;
  createdAtIso: string;
}

export interface SmaranArtifact extends ArtifactModelMeta {
  id: string;
  audioId: string;
  shrutiId: string;
  tier: LadderTier;
  posture: PostureMode;
  title: string;
  summary: string;
  keyPoints: string[];
  wikiLinks: string[];
  createdAtIso: string;
}

export interface MannanSynthesis extends ArtifactModelMeta {
  id: string;
  title: string;
  tier: LadderTier;
  sourceAudioIds: string[];
  sourceSmaranIds: string[];
  sourcePdfIds: string[];
  bodyMarkdown: string;
  updatedAtIso: string;
}

export interface SaarVaultState {
  audios: AudioRecordItem[];
  pdfs: PdfSourceItem[];
  shrutis: ShrutiArtifact[];
  smarans: SmaranArtifact[];
  mannans: MannanSynthesis[];
  /**
   * Tombstone map of permanently deleted item IDs & cloud references -> ISO timestamp.
   * Ensures deleted tapes and artifacts never reappear after cloud sync / reload.
   */
  deletedIds?: Record<string, string>;
  /**
   * Map of audio IDs whose raw audio binary was intentionally purged (keeping transcripts/reflections) -> ISO timestamp.
   * Prevents cloud sync from restoring purged raw audio bytes or re-discovering deleted audio blobs.
   */
  purgedAudioIds?: Record<string, string>;
}

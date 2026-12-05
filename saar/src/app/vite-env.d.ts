/// <reference types="vite/client" />

declare module '@project-yantra/yantra-sdk' {
  export type AuthProvider = 'google' | 'microsoft' | 'apple' | 'local';
  export type StorageProvider =
    | 'google-drive'
    | 'onedrive'
    | 'local'
    | { target: string; folderName?: string; [key: string]: unknown };
  export type StorageLocation = StorageProvider;
  export type VaultRole = 'owner' | 'beneficiary';
  export type ModelTier = 'high' | 'medium' | 'low';
  export type ApiProtocol = 'openai-compatible' | 'google-gemini' | 'anthropic' | 'sarvam' | 'custom';
  export type ExportFormat =
    | 'm4a' | 'webm' | 'wav'
    | 'md' | 'pdf' | 'docx' | 'txt'
    | 'json' | 'opml' | 'mm' | 'svg' | 'png'
    | 'yantra-vault' | 'yantra-invite';

  export interface UserSession {
    id: string;
    email: string;
    name: string;
    provider: AuthProvider;
    accessToken?: string;
    expiresAt?: number;
    isAdmin: boolean;
  }

  export interface ModelSpec {
    id: string;
    label: string;
    size?: string;
    tier: ModelTier;
    capabilities: Array<'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'>;
    enabled: boolean;
  }

  export interface RegistryModel extends ModelSpec {
    labId?: string;
    labName?: string;
    baseUrl?: string;
    protocol?: ApiProtocol;
  }

  export interface LabDefinition {
    id: string;
    name: string;
    baseUrl: string;
    protocol: ApiProtocol;
    isUnlisted?: boolean;
    models: ModelSpec[];
  }

  export interface GlobalModelCatalog {
    version: string;
    updatedAt: string;
    labs: LabDefinition[];
  }

  export interface ContentManifestItem {
    id: string;
    title: string;
    stage: 'shruti' | 'smaran' | 'manan' | 'manthan' | 'raw';
    authorEmail: string;
    authorName: string;
    visibility: 'private-draft' | 'shared';
    fileName: string;
    format: ExportFormat;
    updatedAt: string;
  }

  export interface YantraEnvelope<T = unknown> {
    format?: string;
    version: string;
    sourceApp?: string;
    targetApp?: string;
    kind?: string;
    title?: string;
    createdAt: string;
    payload: T;
  }

  export function createYantraEnvelope<T = unknown>(
    payload?: T,
    sourceApp?: string
  ): YantraEnvelope<T>;

  export interface OpenSaveOptions {
    purpose: 'key-vault' | 'invite-bundle' | 'content' | 'export';
    preferredProvider?: StorageProvider;
    acceptFormats?: ExportFormat[];
    suggestedFileName?: string;
    folderId?: string;
  }

  export interface PickedFileResult {
    name: string;
    provider: StorageProvider;
    fileId?: string;
    shareUrl?: string;
    contentText?: string;
    contentBytes?: ArrayBuffer;
  }

  export class YantraAuth {
    constructor(config?: Record<string, unknown>);
    getSession(): UserSession | null;
    getCloudSession(provider?: unknown): UserSession | null;
    isUnlocked(): boolean;
    hasPasskey(): boolean;
    unlockWithPassword(password: string): Promise<boolean>;
    unlockWithPasskey(): Promise<boolean>;
    registerPasskey(label?: unknown): Promise<boolean>;
    lock(): void;
    getDefaultStorageProvider(): StorageProvider;
    signIn(provider: AuthProvider): Promise<UserSession | null>;
    signInGoogle(): Promise<UserSession | null>;
    signInMicrosoft(): Promise<UserSession | null>;
    handleRedirectCallback(): Promise<UserSession | null>;
    signOut(): void;
  }

  export class ByodStorage {
    constructor(auth?: YantraAuth);
    openVaultOrFile(options: OpenSaveOptions): Promise<PickedFileResult>;
    saveVaultOrFile(
      data: string | Blob | ArrayBuffer,
      format: ExportFormat,
      options: OpenSaveOptions
    ): Promise<{ fileName: string; fileId?: string; shareUrl?: string; provider: StorageProvider }>;
  }

  export class YantraStorage extends ByodStorage {
    [key: string]: any;
  }

  export class VaultManager {
    constructor(auth?: YantraAuth, storage?: ByodStorage, registryUrl?: string);
    fetchGlobalCatalog(forceRefresh?: boolean): Promise<GlobalModelCatalog>;
    getEnabledModelsForStage(
      capability?: 'chat' | 'audio' | 'transcription' | 'vision' | 'reasoning'
    ): Array<{ labId: string; labName: string; model: ModelSpec }>;
    executeModelRequest(params: {
      labId: string;
      modelId: string;
      endpointPath: string;
      body: unknown;
    }): Promise<Response>;
    savePrivateDraft(
      item: Omit<ContentManifestItem, 'visibility' | 'updatedAt' | 'authorEmail' | 'authorName'>,
      content: string | Blob | ArrayBuffer
    ): Promise<ContentManifestItem>;
    publishDraftToSharedFolder(
      draft: ContentManifestItem,
      content: string | Blob | ArrayBuffer,
      sharedFolderId: string,
      targetProvider?: StorageProvider
    ): Promise<ContentManifestItem>;
    [key: string]: any;
  }

  export class YantraRegistry extends VaultManager {
    [key: string]: any;
  }

  export class YantraModelAPI {
    constructor(...args: unknown[]);
    [key: string]: any;
  }

  export const VaultPanel: React.FC<{
    auth?: YantraAuth;
    vaultManager?: VaultManager;
    onVaultStateChange?: () => void;
    [key: string]: any;
  }>;
}

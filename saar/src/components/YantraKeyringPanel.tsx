import React, { useEffect, useState } from 'react';
import {
  ApiProtocol,
  ModelSpec,
  StorageProvider,
  VaultPanel,
  YantraModelAPI,
} from '@project-yantra/yantra-sdk';
import {
  yantraAuth as saarAuth,
  yantraRegistry as saarVault,
} from '../services/yantra';

type SaarStage = 'shruti' | 'smaran' | 'mannan' | 'manthan';
type StageModelAssignment = Partial<Record<SaarStage, { labId: string; modelId: string }>>;

function getActiveWorkspace() {
  return saarVault.getActiveWorkspace?.() || null;
}

function getModelsForSaarStage(stage: SaarStage) {
  const cap = stage === 'shruti' ? 'transcription' : 'chat';
  return saarVault.getEnabledModelsForStage(cap);
}

function saveStageAssignments(assignments: StageModelAssignment) {
  saarVault.setStageAssignments?.(assignments as Record<string, { labId: string; modelId: string }>);
}

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
  onSwitchWorkspace?: () => void;
}

interface StageOptionItem {
  labId: string;
  labName: string;
  model: ModelSpec;
}

interface DriveFolderItem {
  id: string;
  name: string;
}

interface DiscoveredModelItem {
  id: string;
  label: string;
  capabilities: ModelSpec['capabilities'];
}

interface DiscoveredProviderResult {
  labId: string;
  labName: string;
  baseUrl: string;
  protocol: ApiProtocol;
  models: DiscoveredModelItem[];
}

interface ModelsDevProviderEntry {
  id?: string;
  name?: string;
  api?: string;
  npm?: string;
  models?: Record<
    string,
    {
      id?: string;
      name?: string;
      modalities?: { input?: string[]; output?: string[] };
      reasoning?: boolean;
    }
  >;
}

let cachedModelsDevDirectory: Record<string, ModelsDevProviderEntry> | null = null;

function inferProtocolFromProvider(id: string, api?: string, npm?: string): ApiProtocol {
  const key = id.toLowerCase();
  const npmLower = (npm || '').toLowerCase();
  const apiLower = (api || '').toLowerCase();
  if (key === 'google' || key === 'gemini' || npmLower.includes('google') || apiLower.includes('generativelanguage.googleapis.com')) {
    return 'google-gemini';
  }
  if (key === 'anthropic' || npmLower.includes('anthropic') || apiLower.includes('api.anthropic.com')) {
    return 'anthropic';
  }
  if (key === 'sarvam' || apiLower.includes('api.sarvam.ai')) {
    return 'sarvam';
  }
  return 'openai-compatible';
}

function inferCapabilitiesFromModel(
  id: string,
  modalities?: { input?: string[]; output?: string[] },
  reasoning?: boolean
): ModelSpec['capabilities'] {
  const lower = id.toLowerCase();
  const caps = new Set<string>();
  const inputs = modalities?.input || [];
  if (lower.includes('saaras') || lower.includes('whisper') || lower.includes('stt') || lower.includes('transcribe')) {
    caps.add('audio');
    caps.add('transcription');
  } else {
    caps.add('chat');
    if (reasoning || lower.includes('reason') || lower.includes('r1') || lower.includes('o1') || lower.includes('o3')) {
      caps.add('reasoning');
    }
  }
  if (inputs.includes('audio') || lower.includes('gemini-')) {
    caps.add('audio');
    caps.add('transcription');
  }
  if (inputs.includes('image') || lower.includes('vision') || lower.includes('gemini-')) {
    caps.add('vision');
  }
  return Array.from(caps) as ModelSpec['capabilities'];
}

type ConsoleTab = 'registry' | 'keys' | 'routing';
type VaultActionPanel = 'none' | 'new' | 'open' | 'save';
type ExtendedStage = SaarStage | 'translation';
type ExtendedAssignments = Partial<Record<ExtendedStage, { labId: string; modelId: string }>>;

const STAGES: Array<{ key: ExtendedStage; label: string; hint: string }> = [
  { key: 'shruti', label: 'Shruti (Capture & Transcription)', hint: 'Speech-to-text and audio intake' },
  { key: 'smaran', label: 'Smaran (Structuring & Recall)', hint: 'Clean notes, tags, and summaries' },
  { key: 'mannan', label: 'Mannan (Deep Reflection)', hint: 'Synthesis, patterns, and insights' },
  { key: 'manthan', label: 'Manthan (Group Churn & Synthesis)', hint: 'Collaborative synthesis across shared tapes' },
  { key: 'translation', label: 'Translation', hint: 'Translate transcripts, reflections, and syntheses' },
];

const STORAGE_TARGETS: Array<{ value: StorageProvider; label: string }> = [
  { value: 'google-drive', label: 'Google Drive' },
  { value: 'onedrive', label: 'Microsoft OneDrive' },
  { value: 'local', label: 'Local Device File' },
];

export const YantraKeyringPanel: React.FC<YantraKeyringPanelProps> = ({
  onVaultChange,
  onSwitchWorkspace,
}) => {
  const [activeConsoleTab, setActiveConsoleTab] = useState<ConsoleTab>('registry');
  const [assignments, setAssignments] = useState<ExtendedAssignments>(() =>
    (saarVault.getStageAssignments?.() as ExtendedAssignments) || {}
  );
  const [routingFeedback, setRoutingFeedback] = useState('');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [versionTick, setVersionTick] = useState(0);

  // Persistent Key Vault Bar state (New / Open / Save + Nested Drive Folder Picker)
  const initialVaultCfg = saarVault.getKeyVaultStorageConfig?.() || {
    provider: (saarAuth.getDefaultStorageProvider() || 'local') as StorageProvider,
    folderName: 'YantraVault',
    fileName: 'my-key-vault',
  };
  const [vaultAction, setVaultAction] = useState<VaultActionPanel>('none');
  const [vaultProvider, setVaultProvider] = useState<StorageProvider>(initialVaultCfg.provider);
  const [vaultFolderName, setVaultFolderName] = useState<string>(initialVaultCfg.folderName || 'YantraVault');
  const [vaultFileName, setVaultFileName] = useState<string>(initialVaultCfg.fileName || 'my-key-vault');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultConfirmPassphrase, setVaultConfirmPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultBarMsg, setVaultBarMsg] = useState('');

  // Nested Google Drive Folder Picker state
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');

  // Curated Model Registry state (Tab 1)
  const [selectedKoshModelId, setSelectedKoshModelId] = useState('');
  const [showAddModel, setShowAddModel] = useState(false);
  const [searchProviderQuery, setSearchProviderQuery] = useState('');
  const [searchModelFilter, setSearchModelFilter] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchInlineMsg, setFetchInlineMsg] = useState('');
  const [discoveredProvider, setDiscoveredProvider] = useState<DiscoveredProviderResult | null>(null);
  const [selectedDiscoveredModelId, setSelectedDiscoveredModelId] = useState('');

  useEffect(() => {
    saarVault
      .fetchGlobalCatalog(true)
      .then(() => {
        setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
        setVersionTick((v: number) => v + 1);
      })
      .catch(() => {});
  }, []);

  const activeWs = getActiveWorkspace();
  const wsLoc = activeWs
    ? saarVault.listStorageLocations().find((s) => s.id === activeWs.storageId)
    : undefined;
  const isUnlocked = saarVault.isVaultUnlocked();
  const isOwner = saarVault.getRole() === 'owner';

  // Active curated models in this Key Vault vs. available in Yantra Kosh
  const activeModels = saarVault.listAllModels();
  const activeModelIds = new Set(activeModels.map((m) => m.id));
  const catalog = saarVault.getCachedCatalog();
  const availableFromKosh: Array<{ labId: string; labName: string; model: ModelSpec }> = [];
  if (catalog?.labs) {
    for (const lab of catalog.labs) {
      for (const m of lab.models) {
        if (!activeModelIds.has(m.id)) {
          availableFromKosh.push({ labId: lab.id, labName: lab.name, model: m });
        }
      }
    }
  }

  const loadDriveFolders = async (parentId: string) => {
    const token = saarAuth.getSession()?.accessToken;
    if (!token) {
      setVaultBarMsg('Sign in with Google to browse Google Drive folders.');
      return;
    }
    setLoadingFolders(true);
    try {
      const q = encodeURIComponent(
        `trashed = false and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents`
      );
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=name&fields=files(id,name)&pageSize=50`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(`Drive folder list failed (HTTP ${res.status}).`);
      const data = (await res.json()) as { files?: DriveFolderItem[] };
      setDriveFolders(data.files || []);
    } catch (err) {
      setVaultBarMsg(err instanceof Error ? err.message : 'Unable to load Drive folders.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleOpenFolderPicker = () => {
    setShowFolderPicker(true);
    setFolderTrail([{ id: 'root', name: 'My Drive' }]);
    void loadDriveFolders('root');
  };

  const handleCreateSubfolder = async () => {
    const clean = newSubfolderName.trim();
    const token = saarAuth.getSession()?.accessToken;
    if (!clean || !token) return;
    const parent = folderTrail[folderTrail.length - 1];
    setLoadingFolders(true);
    try {
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: clean,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parent.id],
        }),
      });
      if (!res.ok) throw new Error(`Could not create subfolder (HTTP ${res.status}).`);
      const created = (await res.json()) as DriveFolderItem;
      setNewSubfolderName('');
      setFolderTrail((prev) => [...prev, created]);
      await loadDriveFolders(created.id);
    } catch (err) {
      setVaultBarMsg(err instanceof Error ? err.message : 'Failed to create subfolder.');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleUseCurrentFolder = () => {
    const current = folderTrail[folderTrail.length - 1];
    setVaultFolderName(current.id === 'root' ? 'My Drive' : current.name);
    setShowFolderPicker(false);
  };

  const handleNewVault = async () => {
    setVaultBarMsg('');
    if (!vaultPassphrase.trim() || vaultPassphrase.trim().length < 4) {
      setVaultBarMsg('Enter a passphrase of at least 4 characters.');
      return;
    }
    if (vaultPassphrase.trim() !== vaultConfirmPassphrase.trim()) {
      setVaultBarMsg('Passphrases do not match.');
      return;
    }
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      saarVault.createNewOwnerVault(vaultPassphrase.trim());
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder);
      setVaultPassphrase('');
      setVaultConfirmPassphrase('');
      setVaultAction('none');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`New Key Vault created & saved → ${vaultProvider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Failed to create Key Vault.'}`);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleOpenVault = async () => {
    setVaultBarMsg('');
    if (!vaultPassphrase.trim()) {
      setVaultBarMsg('Enter the Key Vault passphrase.');
      return;
    }
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || undefined;
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.unlockOwnerVault(
        vaultPassphrase.trim(),
        vaultProvider,
        undefined,
        cleanFile,
        cleanFolder
      );
      setVaultPassphrase('');
      setVaultAction('none');
      setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Unlocked Key Vault from ${vaultProvider} / ${cleanFolder || 'Drive'}.`);
    } catch (err) {
      setVaultBarMsg(
        `Error: ${(err as Error).message || 'Incorrect passphrase or vault not found in that folder.'}`
      );
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveVault = async () => {
    if (!isOwner) return;
    setVaultBarMsg('');
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder);
      setVaultAction('none');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Key Vault saved → ${vaultProvider} / ${cleanFolder} / ${cleanFile}.yantra-vault`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Failed to save Key Vault.'}`);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleRemoveModelFromVault = async (modelId: string) => {
    if (!isOwner) return;
    try {
      saarVault.toggleModelEnabled(modelId, false);
      await saarVault.saveOwnerVault();
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Removed "${modelId}" from this Key Vault (Yantra Kosh catalog unchanged).`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not remove model.'}`);
    }
  };

  const handleAddKoshModelToVault = async () => {
    if (!isOwner || !selectedKoshModelId) return;
    try {
      saarVault.toggleModelEnabled(selectedKoshModelId, true);
      await saarVault.saveOwnerVault();
      setSelectedKoshModelId('');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg('Model added to this Key Vault.');
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not add model.'}`);
    }
  };

  const handleFetchProviderModels = async () => {
    const providerQuery = searchProviderQuery.trim();
    const modelFilter = searchModelFilter.trim().toLowerCase();
    setFetchInlineMsg('');
    setDiscoveredProvider(null);
    setSelectedDiscoveredModelId('');

    if (!providerQuery) {
      setFetchInlineMsg('Error: Enter a company / provider name (e.g., Sarvam, Google, OpenAI, Mistral, Groq).');
      return;
    }

    setFetchingModels(true);
    try {
      const qLower = providerQuery.toLowerCase();
      let labId = '';
      let labName = '';
      let baseUrl = '';
      let protocol: ApiProtocol = 'openai-compatible';
      const modelMap = new Map<string, DiscoveredModelItem>();

      // 1. Check built-in regional/specialized providers (Sarvam, SubQ)
      if (qLower.includes('sarvam')) {
        labId = 'sarvam';
        labName = 'Sarvam AI';
        baseUrl = 'https://api.sarvam.ai';
        protocol = 'sarvam';
        const sarvamKnown: DiscoveredModelItem[] = [
          { id: 'mayura:v1', label: 'Mayura v1 (Translate)', capabilities: ['chat'] as ModelSpec['capabilities'] },
          { id: 'sarvam-translate:v1', label: 'Sarvam Translate v1', capabilities: ['chat'] as ModelSpec['capabilities'] },
          { id: 'saaras:v4', label: 'Saaras v4 (STT)', capabilities: ['audio', 'transcription'] as ModelSpec['capabilities'] },
          { id: 'saaras:v3', label: 'Saaras v3 (STT)', capabilities: ['audio', 'transcription'] as ModelSpec['capabilities'] },
          { id: 'sarvam-105b', label: 'Sarvam-105B', capabilities: ['chat', 'reasoning'] as ModelSpec['capabilities'] },
        ];
        sarvamKnown.forEach((m) => modelMap.set(m.id, m));
      } else if (qLower.includes('subq')) {
        labId = 'subq';
        labName = 'SubQ';
        baseUrl = 'https://api.subq.ai/v1';
        protocol = 'openai-compatible';
        modelMap.set('subq-savant-1.4', {
          id: 'subq-savant-1.4',
          label: 'SubQ Savant 1.4',
          capabilities: ['chat', 'reasoning', 'vision'] as ModelSpec['capabilities'],
        });
      }

      // 2. Query open-source live directory (models.dev) covering hundreds of AI providers
      if (!cachedModelsDevDirectory) {
        try {
          const dirRes = await fetch('https://models.dev/api.json?type=all');
          if (dirRes.ok) {
            cachedModelsDevDirectory = (await dirRes.json()) as Record<string, ModelsDevProviderEntry>;
          }
        } catch {
          // continue with live endpoint probe if offline/blocked
        }
      }

      if (cachedModelsDevDirectory) {
        const entries = Object.entries(cachedModelsDevDirectory);
        const match =
          entries.find(([k, v]) => k.toLowerCase() === qLower || (v.name || '').toLowerCase() === qLower) ||
          entries.find(([k, v]) => k.toLowerCase().includes(qLower) || (v.name || '').toLowerCase().includes(qLower));

        if (match) {
          const [matchedKey, entry] = match;
          if (!labId) {
            labId = (entry.id || matchedKey).toLowerCase();
            labName = entry.name || matchedKey;
            protocol = inferProtocolFromProvider(labId, entry.api, entry.npm);
            baseUrl =
              entry.api ||
              (protocol === 'google-gemini'
                ? 'https://generativelanguage.googleapis.com/v1beta'
                : protocol === 'anthropic'
                ? 'https://api.anthropic.com/v1'
                : '');
          }
          if (entry.models) {
            for (const [mKey, mObj] of Object.entries(entry.models)) {
              const id = mObj.id || mKey;
              if (!modelMap.has(id)) {
                modelMap.set(id, {
                  id,
                  label: mObj.name || id,
                  capabilities: inferCapabilitiesFromModel(id, mObj.modalities, mObj.reasoning),
                });
              }
            }
          }
        }
      }

      if (!labId) {
        setFetchInlineMsg(`Error: No such model provider found for "${providerQuery}".`);
        return;
      }

      // 3. If the user already has a saved API key for this provider, also fetch live /models directly
      const savedKey = (saarVault.getProviderKey?.(labId) || '').trim();
      if (savedKey && baseUrl) {
        try {
          const cleanBase = baseUrl.replace(/\/+$/, '');
          if (protocol === 'google-gemini') {
            const r = await fetch(`${cleanBase}/models`, { headers: { 'x-goog-api-key': savedKey } });
            if (r.ok) {
              const d = (await r.json()) as { models?: Array<{ name?: string; displayName?: string }> };
              for (const m of d.models || []) {
                const id = (m.name || '').replace(/^models\//, '');
                if (id && !modelMap.has(id)) {
                  modelMap.set(id, {
                    id,
                    label: m.displayName || id,
                    capabilities: inferCapabilitiesFromModel(id),
                  });
                }
              }
            }
          } else if (protocol === 'sarvam') {
            const origin = new URL(cleanBase).origin;
            const r = await fetch(`${origin}/v2/models`, { headers: { 'api-subscription-key': savedKey } });
            if (r.ok) {
              const d = (await r.json()) as { data?: Array<{ id?: string }> };
              for (const m of d.data || []) {
                if (m.id && !modelMap.has(m.id)) {
                  modelMap.set(m.id, {
                    id: m.id,
                    label: m.id,
                    capabilities: inferCapabilitiesFromModel(m.id),
                  });
                }
              }
            }
          } else {
            const headers: Record<string, string> =
              protocol === 'anthropic'
                ? { 'x-api-key': savedKey, 'anthropic-version': '2023-06-01' }
                : { Authorization: `Bearer ${savedKey}` };
            const r = await fetch(`${cleanBase}/models`, { headers });
            if (r.ok) {
              const d = (await r.json()) as { data?: Array<{ id?: string; display_name?: string }> };
              for (const m of d.data || []) {
                if (m.id && !modelMap.has(m.id)) {
                  modelMap.set(m.id, {
                    id: m.id,
                    label: m.display_name || m.id,
                    capabilities: inferCapabilitiesFromModel(m.id),
                  });
                }
              }
            }
          }
        } catch {
          // Directory results still apply
        }
      }

      let models = Array.from(modelMap.values());
      if (modelFilter) {
        models = models.filter(
          (m) => m.id.toLowerCase().includes(modelFilter) || m.label.toLowerCase().includes(modelFilter)
        );
      }
      models.sort((a, b) => a.label.localeCompare(b.label));

      if (models.length === 0) {
        setFetchInlineMsg(
          `Found provider "${labName}", but no models matched "${searchModelFilter.trim()}". Clear the model filter and fetch again.`
        );
        return;
      }

      setDiscoveredProvider({ labId, labName, baseUrl, protocol, models });
      setSelectedDiscoveredModelId(models[0].id);
      setFetchInlineMsg(`Found ${models.length} model(s) for ${labName}. Select one below and add.`);
    } catch (err) {
      setFetchInlineMsg(`Error: ${(err as Error).message || 'Could not fetch provider models.'}`);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleAddDiscoveredModel = async () => {
    if (!isOwner || !discoveredProvider || !selectedDiscoveredModelId) return;
    const chosen = discoveredProvider.models.find((m) => m.id === selectedDiscoveredModelId);
    if (!chosen) return;
    try {
      saarVault.addCustomModel({
        labId: discoveredProvider.labId,
        labName: discoveredProvider.labName,
        baseUrl: discoveredProvider.baseUrl,
        protocol: discoveredProvider.protocol,
        model: {
          id: chosen.id,
          label: chosen.label,
          tier: 'standard' as ModelSpec['tier'],
          enabled: true,
          capabilities: chosen.capabilities,
        },
      });
      await saarVault.saveOwnerVault();
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setFetchInlineMsg(`Added "${chosen.label}" (${chosen.id}) to this Key Vault.`);
      setVaultBarMsg(`Added "${chosen.label}" (${chosen.id}) to this Key Vault.`);
    } catch (err) {
      setFetchInlineMsg(`Error: ${(err as Error).message || 'Could not add model.'}`);
    }
  };

  const handleAssignModel = (stage: ExtendedStage, compositeValue: string) => {
    if (!isOwner) return;
    const next: ExtendedAssignments = { ...assignments };
    if (!compositeValue) {
      delete next[stage];
    } else {
      const [labId, modelId] = compositeValue.split('::');
      next[stage] = { labId, modelId };
    }
    setAssignments(next);
    setRoutingFeedback('Unsaved changes — click "Save Stage Routing" to persist to your Key Vault.');
  };

  const handleSaveRouting = async () => {
    if (!isOwner) return;
    setIsSavingRouting(true);
    setRoutingFeedback('');
    try {
      saarVault.setStageAssignments?.(assignments as Record<string, { labId: string; modelId: string }>);
      saveStageAssignments(assignments as StageModelAssignment);
      await saarVault.saveOwnerVault();
      onVaultChange?.();
      setRoutingFeedback('Process-to-model allocation saved inside your encrypted Key Vault.');
    } catch (err) {
      setRoutingFeedback(`Error saving routing: ${(err as Error).message || 'Save failed.'}`);
    } finally {
      setIsSavingRouting(false);
    }
  };

  const handleSignOut = () => {
    saarVault.lockVault?.();
    saarAuth.signOut();
    window.location.reload();
  };

  const getStageOptions = (stage: ExtendedStage): StageOptionItem[] => {
    if (stage === 'translation') {
      return saarVault.getEnabledModelsForStage('chat');
    }
    return getModelsForSaarStage(stage);
  };

  const inputStyle: React.CSSProperties = {
    padding: '7px 9px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: '12.5px',
    width: '100%',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      {/* Persistent Workspace & Key Vault Bar (Always Visible Across All 3 Tabs) */}
      <div
        style={{
          display: 'grid',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: 'ui-monospace, monospace',
                fontSize: '10.5px',
                letterSpacing: '0.08em',
                color: '#756C62',
              }}
            >
              WORKSPACE: {activeWs ? activeWs.name : 'LOCAL'} ({wsLoc ? `${wsLoc.provider} / ${wsLoc.folderName}` : 'Device'})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: isUnlocked ? '#2E6B3E' : '#B85D3B',
                }}
              />
              <strong style={{ fontSize: '13.5px', color: '#2B2622' }}>
                Key Vault: {isOwner ? `${vaultProvider} / ${vaultFolderName}` : 'Shared Invite (Read-Only)'}
              </strong>
              <span style={{ fontSize: '12px', color: '#756C62' }}>
                ({isUnlocked ? 'Unlocked' : 'Locked'})
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {isOwner && (
              <>
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => setVaultAction(vaultAction === 'new' ? 'none' : 'new')}
                >
                  New Vault
                </button>
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => setVaultAction(vaultAction === 'open' ? 'none' : 'open')}
                >
                  Open Vault
                </button>
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  disabled={!isUnlocked}
                  onClick={() => setVaultAction(vaultAction === 'save' ? 'none' : 'save')}
                >
                  Save Vault
                </button>
              </>
            )}
            {onSwitchWorkspace && (
              <button type="button" className="saar-btn saar-btn-sm" onClick={onSwitchWorkspace}>
                Switch WS
              </button>
            )}
            <button
              type="button"
              className="saar-btn saar-btn-sm"
              style={{ borderColor: '#A33E2B', color: '#A33E2B' }}
              onClick={handleSignOut}
            >
              Log Out
            </button>
          </div>
        </div>

        {/* Owner-Only New / Open / Save Key Vault Drawer */}
        {isOwner && vaultAction !== 'none' && (
          <div
            style={{
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid #B85D3B',
              background: '#F4EFE4',
              display: 'grid',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '13px' }}>
                {vaultAction === 'new'
                  ? 'Create New Key Vault'
                  : vaultAction === 'open'
                  ? 'Open Existing Key Vault'
                  : 'Save Key Vault Location'}
              </strong>
              {wsLoc && (
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => {
                    setVaultProvider(wsLoc.provider);
                    setVaultFolderName(wsLoc.folderName);
                  }}
                >
                  Use WS Folder ({wsLoc.folderName})
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
              <select
                value={vaultProvider}
                onChange={(e) => setVaultProvider(e.target.value as StorageProvider)}
                style={inputStyle}
              >
                {STORAGE_TARGETS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  value={vaultFolderName}
                  onChange={(e) => setVaultFolderName(e.target.value)}
                  placeholder="Folder name"
                  style={inputStyle}
                />
                {vaultProvider === 'google-drive' && (
                  <button
                    type="button"
                    className="saar-btn saar-btn-sm"
                    onClick={handleOpenFolderPicker}
                  >
                    Browse…
                  </button>
                )}
              </div>
              <input
                type="text"
                value={vaultFileName}
                onChange={(e) => setVaultFileName(e.target.value)}
                placeholder="Vault file name"
                style={inputStyle}
              />
            </div>

            {showFolderPicker && vaultProvider === 'google-drive' && (
              <div
                style={{
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid #C8BFB2',
                  background: '#FBF8F1',
                  display: 'grid',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', fontSize: '12px' }}>
                  {folderTrail.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <span>/</span>}
                      <button
                        type="button"
                        onClick={() => {
                          const next = folderTrail.slice(0, idx + 1);
                          setFolderTrail(next);
                          void loadDriveFolders(next[next.length - 1].id);
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          fontWeight: idx === folderTrail.length - 1 ? 700 : 400,
                        }}
                      >
                        {f.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
                <div style={{ maxHeight: 120, overflowY: 'auto', display: 'grid', gap: '4px' }}>
                  {loadingFolders ? (
                    <span style={{ fontSize: '12px', color: '#756C62' }}>Loading folders...</span>
                  ) : driveFolders.length === 0 ? (
                    <span style={{ fontSize: '12px', color: '#756C62' }}>No subfolders here.</span>
                  ) : (
                    driveFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className="saar-btn saar-btn-sm"
                        style={{ textAlign: 'left' }}
                        onClick={() => {
                          setFolderTrail((prev) => [...prev, f]);
                          void loadDriveFolders(f.id);
                        }}
                      >
                        📁 {f.name}
                      </button>
                    ))
                  )}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    value={newSubfolderName}
                    onChange={(e) => setNewSubfolderName(e.target.value)}
                    placeholder="New subfolder name"
                    style={inputStyle}
                  />
                  <button
                    type="button"
                    className="saar-btn saar-btn-sm"
                    disabled={loadingFolders || !newSubfolderName.trim()}
                    onClick={() => void handleCreateSubfolder()}
                  >
                    + Create
                  </button>
                  <button
                    type="button"
                    className="saar-btn saar-btn-terracotta saar-btn-sm"
                    onClick={handleUseCurrentFolder}
                  >
                    Use Folder
                  </button>
                </div>
              </div>
            )}

            {(vaultAction === 'new' || vaultAction === 'open') && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <input
                  type="password"
                  value={vaultPassphrase}
                  onChange={(e) => setVaultPassphrase(e.target.value)}
                  placeholder="Key Vault passphrase"
                  style={inputStyle}
                />
                {vaultAction === 'new' && (
                  <input
                    type="password"
                    value={vaultConfirmPassphrase}
                    onChange={(e) => setVaultConfirmPassphrase(e.target.value)}
                    placeholder="Confirm Key Vault passphrase"
                    style={inputStyle}
                  />
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={() => {
                  setVaultAction('none');
                  setShowFolderPicker(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                disabled={vaultBusy}
                onClick={() =>
                  void (vaultAction === 'new'
                    ? handleNewVault()
                    : vaultAction === 'open'
                    ? handleOpenVault()
                    : handleSaveVault())
                }
              >
                {vaultBusy
                  ? 'Working...'
                  : vaultAction === 'new'
                  ? 'Create & Save Vault'
                  : vaultAction === 'open'
                  ? 'Open & Unlock'
                  : 'Save Vault Here'}
              </button>
            </div>
          </div>
        )}

        {vaultBarMsg && (
          <div style={{ fontSize: '12px', color: vaultBarMsg.startsWith('Error') ? '#8E2D1E' : '#2E6B3E' }}>
            {vaultBarMsg}
          </div>
        )}
      </div>

      {/* 3-Rocker Console Navigation: 1. Model Registry -> 2. API Keys -> 3. Process Allocation */}
      <div
        className="saar-rocker"
        style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
        role="tablist"
        aria-label="Workspace Console"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'registry'}
          className={`saar-rocker-btn ${activeConsoleTab === 'registry' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('registry')}
        >
          1. Model Registry
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'keys'}
          className={`saar-rocker-btn ${activeConsoleTab === 'keys' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('keys')}
        >
          2. API Keys
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'routing'}
          className={`saar-rocker-btn ${activeConsoleTab === 'routing' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('routing')}
        >
          3. Process Allocation
        </button>
      </div>

      {/* Tab 1: Curated Key Vault Model Registry (Active List + Add from Kosh + Add Custom) */}
      {activeConsoleTab === 'registry' && (
        <section
          key={versionTick}
          style={{
            padding: '16px',
            border: '1px solid #D6CFC4',
            borderRadius: '10px',
            background: '#FAF7F0',
            display: 'grid',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <h3 style={{ margin: 0, fontFamily: 'Garamond, "EB Garamond", Georgia, serif', fontSize: '20px' }}>
                Active Models in This Key Vault ({activeModels.length})
              </h3>
              <div style={{ fontSize: '12px', color: '#635B52' }}>
                {isOwner
                  ? 'Add or remove models for this Key Vault without modifying the global Yantra Kosh catalog.'
                  : 'Shared Access Mode (Read-Only): Model roster is controlled by the Key Vault owner.'}
              </div>
            </div>
            {isOwner && (
              <button
                type="button"
                className="saar-btn saar-btn-sm"
                onClick={() => setShowAddModel((v) => !v)}
              >
                {showAddModel ? 'Close Custom Form' : '+ Add Custom Model'}
              </button>
            )}
          </div>

          {/* Active Models Compact Rows */}
          {activeModels.length === 0 ? (
            <p style={{ margin: 0, fontSize: '13px', color: '#635B52' }}>
              No active models in this Key Vault. Add one from Yantra Kosh or add a custom model below.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '6px' }}>
              {activeModels.map((m) => (
                <div
                  key={m.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 12px',
                    borderRadius: '7px',
                    border: '1px solid #E5DED2',
                    background: '#FBF8F1',
                  }}
                >
                  <div>
                    <strong style={{ fontSize: '13px', color: '#2B2622' }}>{m.label}</strong>
                    <div style={{ fontSize: '11.5px', color: '#756C62' }}>
                      ID: {m.id} · {m.capabilities.join(', ')}
                    </div>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      className="saar-btn saar-btn-sm saar-btn-ghost"
                      onClick={() => void handleRemoveModelFromVault(m.id)}
                      title="Remove from this Key Vault"
                    >
                      ✕ Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Add Back From Yantra Kosh Dropdown (Owner Only) */}
          {isOwner && availableFromKosh.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: '8px',
                alignItems: 'center',
                paddingTop: '8px',
                borderTop: '1px solid #E5DED2',
              }}
            >
              <select
                value={selectedKoshModelId}
                onChange={(e) => setSelectedKoshModelId(e.target.value)}
                style={{ ...inputStyle, flex: 1 }}
              >
                <option value="">-- Add a model from Yantra Kosh --</option>
                {availableFromKosh.map(({ labName, model }) => (
                  <option key={model.id} value={model.id}>
                    {labName} — {model.label} ({model.capabilities.join(', ')})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                disabled={!selectedKoshModelId}
                onClick={() => void handleAddKoshModelToVault()}
              >
                + Add
              </button>
            </div>
          )}

          {/* Search & Fetch Provider / Model (Owner Only) */}
          {isOwner && showAddModel && (
            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #C8BFB2',
                background: '#F4EFE4',
                display: 'grid',
                gap: '10px',
              }}
            >
              <strong style={{ fontSize: '13px' }}>
                Search &amp; Fetch Live Models (Any Provider)
              </strong>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  value={searchProviderQuery}
                  onChange={(e) => setSearchProviderQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleFetchProviderModels();
                  }}
                  placeholder="Company / Provider (e.g. Sarvam, Google, Mistral)"
                  style={inputStyle}
                />
                <input
                  type="text"
                  value={searchModelFilter}
                  onChange={(e) => setSearchModelFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleFetchProviderModels();
                  }}
                  placeholder="Optional model filter (e.g. mayura, hydrogen)"
                  style={inputStyle}
                />
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchProviderModels()}
                >
                  {fetchingModels ? 'Fetching...' : 'Fetch'}
                </button>
              </div>

              {discoveredProvider && (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <select
                    value={selectedDiscoveredModelId}
                    onChange={(e) => setSelectedDiscoveredModelId(e.target.value)}
                    style={{ ...inputStyle, flex: 1 }}
                  >
                    {discoveredProvider.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {discoveredProvider.labName} — {m.label} ({m.id})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="saar-btn saar-btn-terracotta saar-btn-sm"
                    disabled={!selectedDiscoveredModelId}
                    onClick={() => void handleAddDiscoveredModel()}
                  >
                    + Add to Vault
                  </button>
                </div>
              )}

              {fetchInlineMsg && (
                <div
                  style={{
                    fontSize: '12px',
                    color: fetchInlineMsg.startsWith('Error') ? '#8E2D1E' : '#2E6B3E',
                  }}
                >
                  {fetchInlineMsg}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Selected Models & API Keys (Dynamically populated from Tab 1) */}
      {activeConsoleTab === 'keys' && (
        <VaultPanel
          auth={saarAuth}
          vaultManager={saarVault}
          onVaultStateChange={() => {
            setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
            setVersionTick((v: number) => v + 1);
            onVaultChange?.();
          }}
        />
      )}

      {/* Tab 3: Process Allocation (Includes Translation + Explicit Save to Key Vault) */}
      {activeConsoleTab === 'routing' && (
        <section
          key={versionTick}
          style={{
            padding: '16px',
            border: '1px solid #D6CFC4',
            borderRadius: '10px',
            background: '#FAF7F0',
            display: 'grid',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h3
              style={{
                margin: 0,
                fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
                fontSize: '20px',
              }}
            >
              Process-to-Model Allocation
            </h3>
            {isOwner && (
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                disabled={isSavingRouting}
                onClick={() => void handleSaveRouting()}
              >
                {isSavingRouting ? 'Saving...' : 'Save Stage Routing'}
              </button>
            )}
          </div>

          <p style={{ margin: 0, fontSize: '0.9rem', color: '#5C5248' }}>
            {isOwner
              ? 'Assign which active model powers each process, then click Save Stage Routing to store inside your encrypted Key Vault.'
              : 'Shared Access Mode (Read-Only): Process-to-model allocations are determined by the Key Vault owner.'}
          </p>

          <div style={{ display: 'grid', gap: '0.85rem' }}>
            {STAGES.map(({ key, label, hint }) => {
              const options: StageOptionItem[] = getStageOptions(key);
              const currentVal = assignments[key]
                ? `${assignments[key]!.labId}::${assignments[key]!.modelId}`
                : '';

              return (
                <div key={key} style={{ display: 'grid', gap: '0.25rem' }}>
                  <label style={{ fontWeight: 600, fontSize: '13.5px' }}>
                    {label}
                    <span
                      style={{
                        display: 'block',
                        fontWeight: 400,
                        fontSize: '0.82rem',
                        color: '#6B6055',
                      }}
                    >
                      {hint}
                    </span>
                  </label>
                  <select
                    value={currentVal}
                    disabled={!isOwner}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      handleAssignModel(key, e.target.value)
                    }
                    style={{
                      padding: '0.55rem',
                      borderRadius: '6px',
                      border: '1px solid #C8BFB2',
                      background: isOwner ? '#FBF8F1' : '#EFECE4',
                      color: '#2B2622',
                      cursor: isOwner ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <option value="">-- Select Model --</option>
                    {options.map(({ labId, labName, model }: StageOptionItem) => (
                      <option key={`${labId}::${model.id}`} value={`${labId}::${model.id}`}>
                        {labName} — {model.label} ({model.tier})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {routingFeedback && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: '#F3EFE6',
                border: '1px solid #C8BFB2',
                fontSize: '12.5px',
                color: '#3B342D',
              }}
            >
              {routingFeedback}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default YantraKeyringPanel;

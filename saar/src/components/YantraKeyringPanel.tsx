import React, { useEffect, useState } from 'react';
import {
  ModelSpec,
  StorageProvider,
  VaultPanel,
} from '@project-yantra/yantra-sdk';
import {
  yantraAuth as saarAuth,
  yantraRegistry as saarVault,
} from '../services/yantra';
import {
  normalizeProviderId,
  PreflightResult,
  testProviderKeyLive,
} from '../services/apiPreflight';

type SaarStage = 'shruti' | 'smaran' | 'mannan' | 'manthan';
type ExtendedStage = SaarStage | 'translation';
type ExtendedAssignments = Partial<Record<ExtendedStage, { labId: string; modelId: string }>>;

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
  onSwitchWorkspace?: () => void;
  onOpenUnlockModal?: (reason?: string) => void;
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

type ConsoleTab = 'registry' | 'keys' | 'routing';
type VaultActionPanel = 'none' | 'new' | 'open' | 'invite' | 'save';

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
  onOpenUnlockModal,
}) => {
  const [activeConsoleTab, setActiveConsoleTab] = useState<ConsoleTab>('registry');
  const [assignments, setAssignments] = useState<ExtendedAssignments>(() =>
    (saarVault.getStageAssignments?.() as ExtendedAssignments) || {}
  );
  const [routingFeedback, setRoutingFeedback] = useState('');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [versionTick, setVersionTick] = useState(0);

  // Live API Preflight Test State (Tab 3)
  const [stageTests, setStageTests] = useState<Partial<Record<ExtendedStage, PreflightResult>>>({});
  const [testingStage, setTestingStage] = useState<ExtendedStage | null>(null);

  // Independent Ecosystem Key Vault Bar state
  const initialVaultCfg = saarVault.getKeyVaultStorageConfig();
  const [vaultAction, setVaultAction] = useState<VaultActionPanel>('none');
  const [vaultProvider, setVaultProvider] = useState<StorageProvider>(initialVaultCfg.provider);
  const [vaultFolderName, setVaultFolderName] = useState<string>(initialVaultCfg.folderName || 'YantraVault');
  const [vaultFolderId, setVaultFolderId] = useState<string | undefined>(initialVaultCfg.folderId);
  const [vaultFileName, setVaultFileName] = useState<string>(initialVaultCfg.fileName || 'my-key-vault');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultConfirmPassphrase, setVaultConfirmPassphrase] = useState('');
  const [invitePasscode, setInvitePasscode] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultBarMsg, setVaultBarMsg] = useState('');

  // Nested Google Drive Folder Picker state for Key Vault location
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderTrail, setFolderTrail] = useState<DriveFolderItem[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');

  // Curated Yantra Kosh Model Roster state (Tab 1 — end users select only from catalog.json)
  const [selectedKoshModelId, setSelectedKoshModelId] = useState('');
  const [koshSearchFilter, setKoshSearchFilter] = useState('');

  useEffect(() => {
    saarVault
      .fetchGlobalCatalog(true)
      .then(() => {
        setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
        setVersionTick((v) => v + 1);
      })
      .catch(() => {});
  }, []);

  const activeWs = saarVault.getActiveWorkspace?.() || null;
  const wsLoc = activeWs
    ? saarVault.listStorageLocations().find((s) => s.id === activeWs.storageId)
    : undefined;
  const isUnlocked = saarVault.isVaultUnlocked();
  const isSharedReadOnly = isUnlocked && saarVault.getRole() !== 'owner';
  const canEditWorkspace = !isSharedReadOnly;
  const savedVaultDescriptors = saarVault.listVaultDescriptors();
  const liveVaultCfg = saarVault.getKeyVaultStorageConfig();

  const selectedModels = saarVault.listAllModels();
  const selectedModelIds = new Set(selectedModels.map((m) => m.id));
  const unkeyedSelectedModels = isUnlocked ? saarVault.getUnkeyedSelectedModels() : [];
  const unusedVaultProviders = isUnlocked ? saarVault.getUnusedVaultKeyProviders() : [];

  const catalogModels = saarVault.listCatalogModels();
  const filterLower = koshSearchFilter.trim().toLowerCase();
  const availableFromKosh = catalogModels.filter((m) => {
    if (selectedModelIds.has(m.id)) return false;
    if (!filterLower) return true;
    return (
      m.label.toLowerCase().includes(filterLower) ||
      m.id.toLowerCase().includes(filterLower) ||
      m.labName.toLowerCase().includes(filterLower) ||
      m.capabilities.some((c) => c.toLowerCase().includes(filterLower))
    );
  });

  const loadDriveFolders = async (parentId: string) => {
    const token =
      saarAuth.getCloudAccessToken?.('google-drive') || saarAuth.getSession()?.accessToken;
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
    const token =
      saarAuth.getCloudAccessToken?.('google-drive') || saarAuth.getSession()?.accessToken;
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
    const pathLabel = folderTrail.map((f) => f.name).join(' / ');
    setVaultFolderName(current.id === 'root' ? 'My Drive' : pathLabel);
    setVaultFolderId(current.id === 'root' ? undefined : current.id);
    setShowFolderPicker(false);
  };

  const handleNewVault = async () => {
    setVaultBarMsg('');
    if (!vaultPassphrase.trim() || vaultPassphrase.trim().length < 4) {
      setVaultBarMsg('Enter a Key Vault passphrase of at least 4 characters.');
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
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder, vaultFolderId);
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
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.unlockOwnerVault(
        vaultPassphrase.trim(),
        vaultProvider,
        undefined,
        cleanFile,
        cleanFolder,
        vaultFolderId
      );
      setVaultPassphrase('');
      setVaultAction('none');
      setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Unlocked Key Vault from ${vaultProvider} / ${cleanFolder}.`);
    } catch (err) {
      setVaultBarMsg(
        `Error: ${(err as Error).message || 'Incorrect passphrase or vault not found in that folder.'}`
      );
    } finally {
      setVaultBusy(false);
    }
  };

  const handleAcceptInvite = async () => {
    setVaultBarMsg('');
    if (!invitePasscode.trim()) {
      setVaultBarMsg('Enter the shared invite passcode.');
      return;
    }
    setVaultBusy(true);
    try {
      await saarVault.acceptSharedAccessInvite(invitePasscode.trim(), vaultProvider);
      setInvitePasscode('');
      setVaultAction('none');
      setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg('Connected via Shared Invite (Read-Only).');
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not open shared invite.'}`);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveVault = async () => {
    if (isSharedReadOnly || !isUnlocked) return;
    setVaultBarMsg('');
    setVaultBusy(true);
    try {
      const cleanFolder = vaultFolderName.trim() || 'YantraVault';
      const cleanFile = vaultFileName.trim() || 'my-key-vault';
      await saarVault.saveOwnerVault(vaultProvider, cleanFile, cleanFolder, vaultFolderId);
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

  const handleLinkWorkspacePreferredVault = (vaultId: string) => {
    if (!activeWs) return;
    saarVault.setWorkspaceVaultId(activeWs.id, vaultId || undefined);
    void saarVault.pushWorkspacesToCloud().catch(() => {});
    setVersionTick((v) => v + 1);
    setVaultBarMsg(
      vaultId
        ? `Linked preferred Key Vault to "${activeWs.name}".`
        : `Cleared preferred Key Vault link for "${activeWs.name}".`
    );
  };

  const handleRemoveModelFromWorkspace = (modelId: string) => {
    if (!canEditWorkspace) return;
    try {
      saarVault.toggleModelEnabled(modelId, false);
      // Clean any stage assignment referencing the removed model
      const currentAssign = { ...assignments };
      let changedAssign = false;
      for (const st of Object.keys(currentAssign) as ExtendedStage[]) {
        if (currentAssign[st]?.modelId === modelId) {
          delete currentAssign[st];
          changedAssign = true;
        }
      }
      if (changedAssign) {
        setAssignments(currentAssign);
        saarVault.setStageAssignments(
          currentAssign as Record<string, { labId: string; modelId: string }>
        );
      }
      void saarVault.pushWorkspacesToCloud().catch(() => {});
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg(`Removed "${modelId}" from this workspace's selected models.`);
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not remove model.'}`);
    }
  };

  const handleAddKoshModelToWorkspace = () => {
    if (!canEditWorkspace || !selectedKoshModelId) return;
    try {
      saarVault.toggleModelEnabled(selectedKoshModelId, true);
      void saarVault.pushWorkspacesToCloud().catch(() => {});
      setSelectedKoshModelId('');
      setVersionTick((v) => v + 1);
      onVaultChange?.();
      setVaultBarMsg('Model added to this workspace. Ensure its provider API key is saved in Tab 2.');
    } catch (err) {
      setVaultBarMsg(`Error: ${(err as Error).message || 'Could not add model.'}`);
    }
  };

  const handleAssignModel = (stage: ExtendedStage, compositeValue: string) => {
    if (!canEditWorkspace) return;
    const next: ExtendedAssignments = { ...assignments };
    if (!compositeValue) {
      delete next[stage];
    } else {
      const [labId, modelId] = compositeValue.split('::');
      next[stage] = { labId, modelId };
    }
    setAssignments(next);
    setStageTests((prev) => {
      const copy = { ...prev };
      delete copy[stage];
      return copy;
    });
    setRoutingFeedback('Unsaved changes — click "Save Stage Routing" to persist to your Workspace.');
  };

  const handleTestStageApi = async (stage: ExtendedStage) => {
    const binding = assignments[stage];
    if (!binding) {
      setStageTests((prev) => ({
        ...prev,
        [stage]: { ok: false, status: 'missing_key', message: 'Select a model for this stage first.' },
      }));
      return;
    }

    const model = saarVault.getModel(binding.modelId);
    if (model?.protocol === 'local') {
      setStageTests((prev) => ({
        ...prev,
        [stage]: { ok: true, status: 'valid', message: 'Local on-device model — no API key needed.' },
      }));
      return;
    }

    if (!saarVault.isVaultUnlocked()) {
      setStageTests((prev) => ({
        ...prev,
        [stage]: { ok: false, status: 'missing_key', message: 'Unlock your Key Vault first.' },
      }));
      onOpenUnlockModal?.('Unlock your Ecosystem Key Vault to run a live API pre-flight test.');
      return;
    }

    setTestingStage(stage);
    try {
      const canonicalLab = normalizeProviderId(binding.labId);
      const apiKey =
        saarVault.getProviderKey?.(binding.labId) ||
        saarVault.getProviderKey?.(canonicalLab) ||
        '';
      const endpointCfg =
        saarVault.getProviderEndpointConfig?.(binding.labId) ||
        saarVault.getProviderEndpointConfig?.(canonicalLab);
      const result = await testProviderKeyLive(canonicalLab, apiKey, endpointCfg?.baseUrl);
      setStageTests((prev) => ({ ...prev, [stage]: result }));
    } finally {
      setTestingStage(null);
    }
  };

  const handleSaveRouting = async () => {
    if (!canEditWorkspace) return;
    setIsSavingRouting(true);
    setRoutingFeedback('');
    try {
      saarVault.setStageAssignments(
        assignments as Record<string, { labId: string; modelId: string }>
      );
      await saarVault.pushWorkspacesToCloud();
      onVaultChange?.();
      setRoutingFeedback('Process-to-model allocation saved to your Workspace.');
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
      return saarVault.getEnabledModelsForStage('translation');
    }
    const cap = stage === 'shruti' ? 'transcription' : 'chat';
    return saarVault.getEnabledModelsForStage(cap);
  };

  const inputStyle: React.CSSProperties = {
    padding: '7px 9px',
    borderRadius: '6px',
    border: '1px solid var(--deck-border)',
    background: 'var(--paper-bg)',
    color: 'var(--ink)',
    fontFamily: 'var(--font-serif)',
    fontSize: '14px',
    width: '100%',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      {/* Independent Workspace & Ecosystem Key Vault Bar */}
      <div
        style={{
          display: 'grid',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid var(--deck-border)',
          background: 'var(--paper-bg)',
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
                fontFamily: 'var(--font-mono)',
                fontSize: '10px',
                letterSpacing: '0.08em',
                color: 'var(--ink-muted)',
              }}
            >
              WORKSPACE (APP DATA): {activeWs ? activeWs.name : 'LOCAL'} (
              {wsLoc ? `${wsLoc.provider} / ${wsLoc.folderName}` : 'Device'})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: isUnlocked ? 'var(--rag-green)' : 'var(--agni-vermilion)',
                }}
              />
              <strong style={{ fontSize: '15px', color: 'var(--ink)' }}>
                Ecosystem Key Vault:{' '}
                {isSharedReadOnly
                  ? 'Shared Invite (Read-Only)'
                  : `${liveVaultCfg.provider} / ${liveVaultCfg.folderName}`}
              </strong>
              <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                ({isUnlocked ? 'Unlocked' : 'Locked'})
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {!isSharedReadOnly && (
              <>
                <button
                  type="button"
                  className="saar-btn saar-btn-sm"
                  onClick={() => setVaultAction(vaultAction === 'open' ? 'none' : 'open')}
                >
                  Open Vault
                </button>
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
                  onClick={() => setVaultAction(vaultAction === 'invite' ? 'none' : 'invite')}
                >
                  Shared Invite
                </button>
                {isUnlocked && (
                  <>
                    <button
                      type="button"
                      className="saar-btn saar-btn-terracotta saar-btn-sm"
                      onClick={() => setVaultAction(vaultAction === 'save' ? 'none' : 'save')}
                    >
                      Save Vault
                    </button>
                    <button
                      type="button"
                      className="saar-btn saar-btn-sm"
                      onClick={() => {
                        saarVault.lockVault();
                        setVersionTick((v) => v + 1);
                        onVaultChange?.();
                        setVaultBarMsg('Key Vault locked.');
                      }}
                    >
                      Lock
                    </button>
                  </>
                )}
              </>
            )}
            {onSwitchWorkspace && (
              <button type="button" className="saar-btn saar-btn-sm" onClick={onSwitchWorkspace}>
                Switch WS
              </button>
            )}
            <button
              type="button"
              className="saar-btn saar-btn-sm saar-btn-danger"
              onClick={handleSignOut}
            >
              Log Out
            </button>
          </div>
        </div>

        {/* Optional Workspace -> Preferred Key Vault Pointer */}
        {activeWs && savedVaultDescriptors.length > 0 && !isSharedReadOnly && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '12.5px', color: 'var(--ink-muted)' }}>
            <span>Preferred Key Vault for "{activeWs.name}":</span>
            <select
              value={activeWs.vaultId || ''}
              onChange={(e) => handleLinkWorkspacePreferredVault(e.target.value)}
              style={{ ...inputStyle, width: 'auto', minWidth: 200, padding: '4px 8px', fontSize: '12.5px' }}
            >
              <option value="">Default active Key Vault</option>
              {savedVaultDescriptors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Independent Key Vault Drawer (New / Open / Invite / Save Location) */}
        {vaultAction !== 'none' && (
          <div
            style={{
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid var(--kesari-saffron)',
              background: 'var(--chassis-bg)',
              display: 'grid',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <strong style={{ fontSize: '14.5px' }}>
                {vaultAction === 'new'
                  ? 'Create New Ecosystem Key Vault'
                  : vaultAction === 'open'
                  ? 'Open Existing Key Vault'
                  : vaultAction === 'invite'
                  ? 'Open Shared Key Vault Invite (Read-Only)'
                  : 'Save Key Vault Location'}
              </strong>
              {vaultAction !== 'invite' && (
                <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                  Reusable across Saar, Shvaas, Sutramandal &amp; Medhava
                </span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
              <select
                value={vaultProvider}
                onChange={(e) => {
                  setVaultProvider(e.target.value as StorageProvider);
                  setVaultFolderId(undefined);
                }}
                style={inputStyle}
              >
                {STORAGE_TARGETS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>

              {vaultAction !== 'invite' && vaultProvider !== 'local' && (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    value={vaultFolderName}
                    onChange={(e) => {
                      setVaultFolderName(e.target.value);
                      setVaultFolderId(undefined);
                    }}
                    placeholder="Vault folder (e.g. YantraVault)"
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
              )}

              {vaultAction !== 'invite' && (
                <input
                  type="text"
                  value={vaultFileName}
                  onChange={(e) => setVaultFileName(e.target.value)}
                  placeholder="Vault file name"
                  style={inputStyle}
                />
              )}
            </div>

            {showFolderPicker && vaultProvider === 'google-drive' && vaultAction !== 'invite' && (
              <div
                style={{
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid var(--deck-border)',
                  background: 'var(--paper-bg)',
                  display: 'grid',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', fontSize: '12.5px' }}>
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
                    <span style={{ fontSize: '12.5px', color: 'var(--ink-muted)' }}>Loading folders...</span>
                  ) : driveFolders.length === 0 ? (
                    <span style={{ fontSize: '12.5px', color: 'var(--ink-muted)' }}>No subfolders here.</span>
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

            {vaultAction === 'invite' && (
              <input
                type="password"
                value={invitePasscode}
                onChange={(e) => setInvitePasscode(e.target.value)}
                placeholder="One-time shared invite passcode"
                style={inputStyle}
              />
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
                    : vaultAction === 'invite'
                    ? handleAcceptInvite()
                    : handleSaveVault())
                }
              >
                {vaultBusy
                  ? 'Working...'
                  : vaultAction === 'new'
                  ? 'Create & Save Vault'
                  : vaultAction === 'open'
                  ? 'Open & Unlock'
                  : vaultAction === 'invite'
                  ? 'Open Shared Invite'
                  : 'Save Vault Here'}
              </button>
            </div>
          </div>
        )}

        {vaultBarMsg && (
          <div style={{ fontSize: '13px', color: vaultBarMsg.startsWith('Error') ? 'var(--agni-vermilion)' : 'var(--rag-green)' }}>
            {vaultBarMsg}
          </div>
        )}
      </div>

      {/* 3-Rocker Console Navigation */}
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

      {/* Tab 1: Curated Yantra Kosh Model Roster (Locked to catalog.json) */}
      {activeConsoleTab === 'registry' && (
        <section
          key={versionTick}
          style={{
            padding: '16px',
            border: '1px solid var(--deck-border)',
            borderRadius: '10px',
            background: 'var(--paper-bg)',
            display: 'grid',
            gap: '12px',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: '22px' }}>
              Selected Models in Saar ({selectedModels.length})
            </h3>
            <div style={{ fontSize: '13.5px', color: 'var(--ink-muted)' }}>
              {canEditWorkspace
                ? 'Choose curated models from Yantra Kosh for this workspace, then enter their provider API keys in Tab 2.'
                : 'Shared Access Mode (Read-Only): Model roster is controlled by the Key Vault owner.'}
            </div>
          </div>

          {selectedModels.length === 0 ? (
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--ink-muted)' }}>
              No models selected yet. Pick curated models from Yantra Kosh below to enable them in Saar.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '6px' }}>
              {selectedModels.map((m) => {
                const isLocal = m.protocol === 'local';
                const hasKey = isLocal || (isUnlocked && saarVault.hasProviderKey(m.labId || m.provider));
                return (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 12px',
                      borderRadius: '7px',
                      border: '1px solid var(--paper-border)',
                      background: 'var(--chassis-bg)',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: '14.5px', color: 'var(--ink)' }}>{m.label}</strong>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '10px', color: 'var(--ink-muted)' }}>
                        ID: {m.id} · {m.capabilities.join(', ')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '10px',
                          color: hasKey
                            ? 'var(--rag-green)'
                            : !isUnlocked
                            ? 'var(--ink-muted)'
                            : 'var(--agni-vermilion)',
                        }}
                      >
                        {isLocal
                          ? '● LOCAL'
                          : !isUnlocked
                          ? '🔒 VAULT LOCKED'
                          : hasKey
                          ? '● KEY READY'
                          : '○ KEY MISSING'}
                      </span>
                      {canEditWorkspace && (
                        <button
                          type="button"
                          className="saar-btn saar-btn-sm saar-btn-ghost"
                          onClick={() => handleRemoveModelFromWorkspace(m.id)}
                          title="Remove from Saar"
                        >
                          ✕ Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {canEditWorkspace && catalogModels.length > 0 && (
            <div
              style={{
                display: 'grid',
                gap: '8px',
                paddingTop: '10px',
                borderTop: '1px solid var(--paper-border)',
              }}
            >
              <input
                type="text"
                value={koshSearchFilter}
                onChange={(e) => setKoshSearchFilter(e.target.value)}
                placeholder="Filter Yantra Kosh catalog (by provider, model name, or capability)..."
                style={inputStyle}
              />
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <select
                  value={selectedKoshModelId}
                  onChange={(e) => setSelectedKoshModelId(e.target.value)}
                  style={{ ...inputStyle, flex: 1 }}
                >
                  <option value="">
                    -- Add curated model from Yantra Kosh ({availableFromKosh.length} available) --
                  </option>
                  {availableFromKosh.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.capabilities.join(', ')})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  disabled={!selectedKoshModelId}
                  onClick={handleAddKoshModelToWorkspace}
                >
                  + Add
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Selected Models & API Keys (Ecosystem Key Vault) */}
      {activeConsoleTab === 'keys' && (
        <VaultPanel
          auth={saarAuth}
          vaultManager={saarVault}
          onVaultStateChange={() => {
            setAssignments((saarVault.getStageAssignments?.() as ExtendedAssignments) || {});
            setVersionTick((v) => v + 1);
            onVaultChange?.();
          }}
        />
      )}

      {/* Tab 3: Process Allocation + Strict Selected ∩ Keyed Rule + Live Pre-Flight API Test */}
      {activeConsoleTab === 'routing' && (
        <section
          key={versionTick}
          style={{
            padding: '16px',
            border: '1px solid var(--deck-border)',
            borderRadius: '10px',
            background: 'var(--paper-bg)',
            display: 'grid',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: '22px' }}>
              Process-to-Model Allocation
            </h3>
            {canEditWorkspace && (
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

          <p style={{ margin: 0, fontSize: '14px', color: 'var(--ink-muted)' }}>
            {canEditWorkspace
              ? 'Only models that are both selected in Tab 1 and backed by a saved API key in Tab 2 appear below.'
              : 'Shared Access Mode (Read-Only): Process-to-model allocations are determined by the Key Vault owner.'}
          </p>

          {!isUnlocked && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '7px',
                background: 'rgba(232, 122, 54, 0.1)',
                border: '1px solid var(--kesari-saffron)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13.5px',
              }}
            >
              <span>Unlock your Ecosystem Key Vault to view and verify cloud models for each stage.</span>
              <button
                type="button"
                className="saar-btn saar-btn-terracotta saar-btn-sm"
                onClick={() =>
                  onOpenUnlockModal
                    ? onOpenUnlockModal('Unlock your Key Vault to map keyed cloud models to Saar stages.')
                    : setActiveConsoleTab('keys')
                }
              >
                Unlock Vault
              </button>
            </div>
          )}

          {isUnlocked && unkeyedSelectedModels.length > 0 && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: '7px',
                background: '#FCECE8',
                border: '1px solid var(--agni-vermilion)',
                fontSize: '13px',
                color: '#8E2D1E',
              }}
            >
              Excluded until API key is entered in Tab 2:{' '}
              <strong>
                {Array.from(new Set(unkeyedSelectedModels.map((m) => m.labName))).join(', ')}
              </strong>{' '}
              ({unkeyedSelectedModels.length} selected model(s) missing keys).
            </div>
          )}

          <div style={{ display: 'grid', gap: '0.9rem' }}>
            {STAGES.map(({ key, label, hint }) => {
              const options: StageOptionItem[] = getStageOptions(key);
              const savedBinding = assignments[key];
              const savedVal = savedBinding ? `${savedBinding.labId}::${savedBinding.modelId}` : '';
              const isSavedValRunnable =
                !savedVal || options.some((o) => `${o.labId}::${o.model.id}` === savedVal);
              const currentVal = isSavedValRunnable ? savedVal : '';
              const testRes = stageTests[key];

              return (
                <div key={key} style={{ display: 'grid', gap: '0.3rem' }}>
                  <label style={{ fontWeight: 600, fontSize: '15px' }}>
                    {label}
                    <span
                      style={{
                        display: 'block',
                        fontWeight: 400,
                        fontSize: '13px',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      {hint}
                    </span>
                  </label>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <select
                      value={currentVal}
                      disabled={!canEditWorkspace}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        handleAssignModel(key, e.target.value)
                      }
                      style={{
                        ...inputStyle,
                        flex: 1,
                        background: canEditWorkspace ? 'var(--paper-bg)' : 'var(--chassis-bg)',
                        cursor: canEditWorkspace ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <option value="">
                        {options.length === 0
                          ? '-- No selected + keyed models for this stage --'
                          : '-- Select Model --'}
                      </option>
                      {options.map(({ labId, labName, model }: StageOptionItem) => (
                        <option key={`${labId}::${model.id}`} value={`${labId}::${model.id}`}>
                          {labName} — {model.label} ({model.tier})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="saar-btn saar-btn-sm"
                      disabled={!currentVal || testingStage === key}
                      onClick={() => void handleTestStageApi(key)}
                      title="Run live pre-flight API check for this stage"
                    >
                      {testingStage === key ? 'Testing...' : 'Test API'}
                    </button>
                  </div>
                  {savedBinding && !isSavedValRunnable && (
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: '10px', color: 'var(--agni-vermilion)' }}>
                      Previously assigned model ({savedBinding.modelId}) is unavailable until selected &amp; keyed.
                    </div>
                  )}
                  {testRes && (
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '10.5px',
                        color: testRes.ok
                          ? 'var(--rag-green)'
                          : testRes.status === 'network_or_cors'
                          ? 'var(--chandan-ochre)'
                          : 'var(--agni-vermilion)',
                      }}
                    >
                      {testRes.ok ? '✓ ' : '✕ '}
                      {testRes.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {isUnlocked && unusedVaultProviders.length > 0 && (
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              Vault keys for unselected providers ({unusedVaultProviders.join(', ')}) are ignored
              here and remain untouched for other Yantra apps.
            </div>
          )}

          {routingFeedback && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: 'var(--chassis-bg)',
                border: '1px solid var(--deck-border)',
                fontSize: '13.5px',
                color: 'var(--ink)',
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

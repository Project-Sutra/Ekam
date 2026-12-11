import React, { useEffect, useState } from 'react';
import {
  ModelSpec,
  VaultPanel,
  YantraSealMark,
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

type ConsoleTab = 'registry' | 'keys' | 'routing';

const STAGES: Array<{ key: ExtendedStage; label: string; hint: string }> = [
  { key: 'shruti', label: 'Shruti (Capture & Transcription)', hint: 'Speech-to-text and audio intake' },
  { key: 'smaran', label: 'Smaran (Structuring & Recall)', hint: 'Clean notes, tags, and summaries' },
  { key: 'mannan', label: 'Mannan (Deep Reflection)', hint: 'Synthesis, patterns, and insights' },
  { key: 'manthan', label: 'Manthan (Group Churn & Synthesis)', hint: 'Collaborative synthesis across shared tapes' },
  { key: 'translation', label: 'Translation', hint: 'Translate transcripts, reflections, and syntheses' },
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
  const [vaultBarMsg, setVaultBarMsg] = useState('');

  // Live API Preflight Test State (Tab 3)
  const [stageTests, setStageTests] = useState<Partial<Record<ExtendedStage, PreflightResult>>>({});
  const [testingStage, setTestingStage] = useState<ExtendedStage | null>(null);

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

  const vaultStatus = saarVault.getKeyVaultStatus();
  const isUnlocked = vaultStatus === 'unlocked';
  const isSharedReadOnly = isUnlocked && saarVault.getRole() !== 'owner';
  const canEditWorkspace = !isSharedReadOnly;
  const savedVaultDescriptors = saarVault.listVaultDescriptorsForProvider();
  const activeVaultDesc = saarVault.getActiveVaultDescriptor();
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

  const vaultStatusColor =
    vaultStatus === 'unlocked'
      ? 'var(--rag-green)'
      : vaultStatus === 'locked'
      ? 'var(--chandan-ochre)'
      : 'var(--agni-vermilion)';

  const vaultHeadline =
    vaultStatus === 'unconfigured'
      ? 'Not configured'
      : isSharedReadOnly
      ? 'Shared Invite (Read-Only)'
      : activeVaultDesc?.name || `${liveVaultCfg.provider} / ${liveVaultCfg.folderName}`;

  const vaultStateBadge =
    vaultStatus === 'unconfigured'
      ? 'Set Up Needed'
      : vaultStatus === 'locked'
      ? 'Locked'
      : 'Unlocked';

  const modalButtonLabel =
    vaultStatus === 'unconfigured'
      ? 'Set Up Key Vault'
      : vaultStatus === 'locked'
      ? 'Unlock / Manage Vault'
      : 'Manage Vault';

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
      {/* Workspace & Ecosystem Key Vault Status Bar — All Vault Actions Route to Key Vault Modal */}
      <div
        style={{
          display: 'grid',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid var(--deck-border)',
          borderTop: '3px solid var(--agni-vermilion)',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <YantraSealMark size={30} />
            <div style={{ minWidth: 0 }}>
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
                  background: vaultStatusColor,
                }}
              />
              <strong style={{ fontSize: '15px', color: 'var(--ink)' }}>
                Ecosystem Key Vault: {vaultHeadline}
              </strong>
              <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                ({vaultStateBadge})
              </span>
            </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {onOpenUnlockModal && (
              <button
                type="button"
                className={
                  vaultStatus === 'unlocked'
                    ? 'saar-btn saar-btn-sm'
                    : 'saar-btn saar-btn-terracotta saar-btn-sm'
                }
                onClick={() =>
                  onOpenUnlockModal(
                    vaultStatus === 'unconfigured'
                      ? 'Create a new Ecosystem Key Vault or scan your cloud drive for an existing vault.'
                      : vaultStatus === 'locked'
                      ? 'Unlock, switch, unlink, or delete your Ecosystem Key Vault.'
                      : 'Manage, lock, move, unlink, or delete your Ecosystem Key Vault.'
                  )
                }
              >
                {modalButtonLabel}
              </button>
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
                          : vaultStatus === 'unconfigured'
                          ? '○ NO VAULT'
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

      {/* Tab 2: Selected Models & API Keys (Routes Vault Operations Back to Key Modal) */}
      {activeConsoleTab === 'keys' && (
        <VaultPanel
          auth={saarAuth}
          vaultManager={saarVault}
          onOpenKeyVaultModal={onOpenUnlockModal}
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
              <span>
                {vaultStatus === 'unconfigured'
                  ? 'Set up your Ecosystem Key Vault to add API keys and map cloud models.'
                  : 'Unlock your Ecosystem Key Vault to view and verify cloud models for each stage.'}
              </span>
              {onOpenUnlockModal && (
                <button
                  type="button"
                  className="saar-btn saar-btn-terracotta saar-btn-sm"
                  onClick={() =>
                    onOpenUnlockModal(
                      vaultStatus === 'unconfigured'
                        ? 'Create or open your Ecosystem Key Vault to configure cloud stages.'
                        : 'Unlock your Key Vault to map keyed cloud models to Saar stages.'
                    )
                  }
                >
                  {vaultStatus === 'unconfigured' ? 'Set Up Vault' : 'Unlock Vault'}
                </button>
              )}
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

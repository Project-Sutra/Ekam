import React, { useEffect, useState } from 'react';
import { ModelRegistryPanel, ModelSpec, VaultPanel } from '@project-yantra/yantra-sdk';
import {
  getActiveWorkspace,
  getModelsForSaarStage,
  saarAuth,
  saarVault,
  SaarStage,
  saveStageAssignments,
  StageModelAssignment,
} from '../services/saarSdkClient';

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
  onSwitchWorkspace?: () => void;
}

interface StageOptionItem {
  labId: string;
  labName: string;
  model: ModelSpec;
}

type ConsoleTab = 'keys' | 'registry' | 'routing';

const STAGES: Array<{ key: SaarStage; label: string; hint: string }> = [
  { key: 'shruti', label: 'Shruti (Capture & Transcription)', hint: 'Speech-to-text and audio intake' },
  { key: 'smaran', label: 'Smaran (Structuring & Recall)', hint: 'Clean notes, tags, and summaries' },
  { key: 'mannan', label: 'Mannan (Deep Reflection)', hint: 'Synthesis, patterns, and insights' },
  { key: 'manthan', label: 'Manthan (Group Churn & Synthesis)', hint: 'Collaborative synthesis across shared tapes' },
];

export const YantraKeyringPanel: React.FC<YantraKeyringPanelProps> = ({
  onVaultChange,
  onSwitchWorkspace,
}) => {
  const [activeConsoleTab, setActiveConsoleTab] = useState<ConsoleTab>('keys');
  const [assignments, setAssignments] = useState<StageModelAssignment>(() =>
    (saarVault.getStageAssignments?.() as StageModelAssignment) || {}
  );
  const [routingFeedback, setRoutingFeedback] = useState('');
  const [isSavingRouting, setIsSavingRouting] = useState(false);
  const [versionTick, setVersionTick] = useState(0);

  useEffect(() => {
    saarVault
      .fetchGlobalCatalog(true)
      .then(() => {
        setAssignments((saarVault.getStageAssignments?.() as StageModelAssignment) || {});
        setVersionTick((v: number) => v + 1);
      })
      .catch(() => {});
  }, []);

  const activeWs = getActiveWorkspace();
  const isUnlocked = saarVault.isVaultUnlocked();
  const isOwner = saarVault.getRole() === 'owner';

  const handleAssignModel = (stage: SaarStage, compositeValue: string) => {
    if (!isOwner) return;
    const next: StageModelAssignment = { ...assignments };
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
      saveStageAssignments(assignments);
      await saarVault.saveOwnerVault();
      onVaultChange?.();
      setRoutingFeedback('Stage-to-model routing saved inside your encrypted Key Vault.');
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

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      {/* Active Workspace Status Strip + Logout */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid #D6CFC4',
          background: '#FAF7F0',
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
            ACTIVE WORKSPACE · {isOwner ? 'KEY VAULT OWNER' : 'SHARED ACCESS (READ-ONLY)'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: isUnlocked ? '#2E6B3E' : '#B85D3B',
              }}
            />
            <strong style={{ fontSize: '14.5px', color: '#2B2622' }}>
              {activeWs ? activeWs.name : 'Offline / Local Device'}
            </strong>
            <span style={{ fontSize: '12px', color: '#756C62' }}>
              ({isUnlocked ? 'Vault Unlocked' : 'Vault Locked'})
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {onSwitchWorkspace && (
            <button
              type="button"
              className="saar-btn saar-btn-sm"
              onClick={onSwitchWorkspace}
            >
              Switch Workspace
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
          aria-selected={activeConsoleTab === 'keys'}
          className={`saar-rocker-btn ${activeConsoleTab === 'keys' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('keys')}
        >
          API Keys
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'registry'}
          className={`saar-rocker-btn ${activeConsoleTab === 'registry' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('registry')}
        >
          Model Registry
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeConsoleTab === 'routing'}
          className={`saar-rocker-btn ${activeConsoleTab === 'routing' ? 'active' : ''}`}
          onClick={() => setActiveConsoleTab('routing')}
        >
          Stage Routing
        </button>
      </div>

      {/* Tab 1: API Keys & Key Vault Save Location (Owner-Only Save) */}
      {activeConsoleTab === 'keys' && (
        <VaultPanel
          auth={saarAuth}
          vaultManager={saarVault}
          onVaultStateChange={() => {
            setAssignments((saarVault.getStageAssignments?.() as StageModelAssignment) || {});
            setVersionTick((v: number) => v + 1);
            onVaultChange?.();
          }}
        />
      )}

      {/* Tab 2: Dedicated Model Registry UI (Owner-Only Edits, Saved to Key Vault) */}
      {activeConsoleTab === 'registry' && (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          {!isOwner && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid #D6CFC4',
                background: '#F4EFE4',
                fontSize: '12.5px',
                color: '#5C5248',
              }}
            >
              Shared Access Mode: Model selection is controlled by the Key Vault owner.
            </div>
          )}
          <div style={!isOwner ? { pointerEvents: 'none', opacity: 0.7 } : undefined}>
            <ModelRegistryPanel
              vaultManager={saarVault}
              onRegistryChange={() => {
                if (isOwner) {
                  void saarVault.saveOwnerVault().catch(() => {});
                }
                setVersionTick((v: number) => v + 1);
                onVaultChange?.();
              }}
            />
          </div>
        </div>
      )}

      {/* Tab 3: Stage Model Routing (Owner-Only Edits + Explicit Save to Key Vault) */}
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
              Stage Model Routing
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
              ? 'Assign which active model powers each stage, then click Save Stage Routing to store inside your encrypted Key Vault.'
              : 'Shared Access Mode (Read-Only): Process-to-model mappings are determined by the Key Vault owner.'}
          </p>

          <div style={{ display: 'grid', gap: '0.85rem' }}>
            {STAGES.map(({ key, label, hint }) => {
              const options: StageOptionItem[] = getModelsForSaarStage(key);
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

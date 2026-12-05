import React, { useEffect, useState } from 'react';
import { ModelSpec, VaultPanel } from '@project-yantra/yantra-sdk';
import {
  getModelsForSaarStage,
  loadStageAssignments,
  saarAuth,
  saarVault,
  SaarStage,
  saveStageAssignments,
  StageModelAssignment,
} from '../services/saarSdkClient';

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
}

interface StageOptionItem {
  labId: string;
  labName: string;
  model: ModelSpec;
}

const STAGES: Array<{ key: SaarStage; label: string; hint: string }> = [
  { key: 'shruti', label: 'Shruti (Capture & Transcription)', hint: 'Speech-to-text and audio intake' },
  { key: 'smaran', label: 'Smaran (Structuring & Recall)', hint: 'Clean notes, tags, and summaries' },
  { key: 'mannan', label: 'Mannan (Deep Reflection)', hint: 'Synthesis, patterns, and insights' },
  { key: 'manthan', label: 'Manthan (Group Churn & Synthesis)', hint: 'Collaborative synthesis across shared tapes' },
];

export const YantraKeyringPanel: React.FC<YantraKeyringPanelProps> = ({ onVaultChange }) => {
  const [assignments, setAssignments] = useState<StageModelAssignment>(loadStageAssignments);
  const [versionTick, setVersionTick] = useState(0);

  useEffect(() => {
    saarVault
      .fetchGlobalCatalog()
      .then(() => setVersionTick((v: number) => v + 1))
      .catch(() => {});
  }, []);

  const handleAssignModel = (stage: SaarStage, compositeValue: string) => {
    const next: StageModelAssignment = { ...assignments };
    if (!compositeValue) {
      delete next[stage];
    } else {
      const [labId, modelId] = compositeValue.split('::');
      next[stage] = { labId, modelId };
    }
    setAssignments(next);
    saveStageAssignments(next);
    onVaultChange?.();
  };

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <VaultPanel
        auth={saarAuth}
        vaultManager={saarVault}
        onVaultStateChange={() => {
          setVersionTick((v: number) => v + 1);
          onVaultChange?.();
        }}
      />

      <section
        key={versionTick}
        style={{
          padding: '1rem',
          border: '1px solid #d6cfc7',
          borderRadius: '10px',
          background: '#faf6f0',
        }}
      >
        <h3 style={{ marginTop: 0 }}>Stage Model Routing</h3>
        <p style={{ marginTop: 0, fontSize: '0.9rem', color: '#5c5248' }}>
          Assign which active model powers each stage. Only models enabled in your catalog and unlocked vault appear below.
        </p>

        <div style={{ display: 'grid', gap: '0.85rem' }}>
          {STAGES.map(({ key, label, hint }) => {
            const options: StageOptionItem[] = getModelsForSaarStage(key);
            const currentVal = assignments[key]
              ? `${assignments[key]!.labId}::${assignments[key]!.modelId}`
              : '';

            return (
              <div key={key} style={{ display: 'grid', gap: '0.25rem' }}>
                <label style={{ fontWeight: 600 }}>
                  {label}
                  <span style={{ display: 'block', fontWeight: 400, fontSize: '0.82rem', color: '#6b6055' }}>
                    {hint}
                  </span>
                </label>
                <select
                  value={currentVal}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    handleAssignModel(key, e.target.value)
                  }
                  style={{ padding: '0.5rem', borderRadius: '6px', border: '1px solid #c7bdb2' }}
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
      </section>
    </div>
  );
};

export default YantraKeyringPanel;

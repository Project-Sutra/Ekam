import React, { useState } from 'react';
import { StorageLocation, YantraVaultPanel } from '@project-yantra/yantra-sdk';
import {
  loadStorageLocation,
  SAAR_APP_ID,
  SAAR_STAGES,
  saveStorageLocation,
  yantraAuth,
  yantraModelApi,
  yantraRegistry,
  yantraStorage,
} from '../services/yantra';

export interface YantraKeyringPanelProps {
  onVaultChange?: () => void;
}

export const YantraKeyringPanel: React.FC<YantraKeyringPanelProps> = ({ onVaultChange }) => {
  const [loc, setLoc] = useState<StorageLocation>(() => loadStorageLocation());
  const [, setTick] = useState(0);

  const refresh = () => {
    setTick((t) => t + 1);
    onVaultChange?.();
  };

  const handleLocChange = (next: StorageLocation) => {
    setLoc(next);
    saveStorageLocation(next);
  };

  const allModels = yantraRegistry.listAllModels();
  const unlocked = yantraAuth.isUnlocked();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Yantra Drop-In UI (Auth, Cloud Drive, Provider Keys + Live Test, Open-Ended Model Registration) */}
      <YantraVaultPanel
        auth={yantraAuth}
        storage={yantraStorage}
        registry={yantraRegistry}
        modelApi={yantraModelApi}
        storageLocation={loc}
        onStorageLocationChange={handleLocChange}
        onUnlocked={refresh}
      />

      {/* 2. Saar's Own Layer: Pick Any Registered Model for Each Saar Function */}
      {unlocked && (
        <div
          style={{
            border: '1px solid var(--paper-border, #d9d2c7)',
            borderRadius: 10,
            padding: 16,
            background: 'var(--paper-bg, #faf8f5)',
          }}
        >
          <div className="saar-deck-heading" style={{ marginBottom: 10 }}>
            <span>Saar Function Routing (Pick Any Model per Stage)</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-muted, #666)', marginBottom: 12 }}>
            Select one or more models for each Saar stage. After changing selections, tap{' '}
            <strong>Save Encrypted Vault</strong> above to persist.
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {SAAR_STAGES.map((stage) => {
              const selectedIds = yantraRegistry.getFunctionModelIds(SAAR_APP_ID, stage.id);
              return (
                <div
                  key={stage.id}
                  style={{
                    border: '1px solid var(--paper-border, #d9d2c7)',
                    borderRadius: 8,
                    padding: 10,
                  }}
                >
                  <div
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      fontWeight: 700,
                      marginBottom: 8,
                    }}
                  >
                    {stage.label} ({selectedIds.length} selected)
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {allModels.map((m) => {
                      const checked = selectedIds.includes(m.id);
                      return (
                        <label
                          key={m.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                            padding: '4px 8px',
                            borderRadius: 6,
                            cursor: 'pointer',
                            border: checked
                              ? '1px solid var(--accent, #b85d3b)'
                              : '1px solid var(--paper-border, #d9d2c7)',
                            background: checked ? 'rgba(184, 93, 59, 0.08)' : 'transparent',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              yantraRegistry.toggleFunctionModel(SAAR_APP_ID, stage.id, m.id);
                              refresh();
                            }}
                          />
                          <span>{m.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

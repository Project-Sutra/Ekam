import React, { useState } from 'react';
import { ContentManifestItem, ExportFormat, StorageProvider } from '@project-yantra/yantra-sdk';
import {
  exportSaarOutput,
  publishSaarDraftToShared,
  saarAuth,
  saarStorage,
  saveSaarPrivateDraft,
} from '../services/saarSdkClient';

export interface CollaborationBarProps {
  itemId: string;
  title: string;
  stage: 'shruti' | 'smaran' | 'manan' | 'manthan';
  content: string;
  onImportedText?: (text: string, fileName: string) => void;
}

export const CollaborationBar: React.FC<CollaborationBarProps> = ({
  itemId,
  title,
  stage,
  content,
  onImportedText,
}) => {
  const [exportFormat, setExportFormat] = useState<ExportFormat>('md');
  const [sharedFolderId, setSharedFolderId] = useState('');
  const [privateDraft, setPrivateDraft] = useState<ContentManifestItem | null>(null);
  const [feedback, setFeedback] = useState('');

  const activeProvider: StorageProvider = saarAuth.getDefaultStorageProvider();

  const handleOpenFromDrive = async () => {
    setFeedback('');
    try {
      const picked = await saarStorage.openVaultOrFile({
        purpose: 'content',
        preferredProvider: activeProvider,
        acceptFormats: ['md', 'txt', 'json'],
      });
      if (picked.contentText && onImportedText) {
        onImportedText(picked.contentText, picked.name);
        setFeedback(`Loaded "${picked.name}" from ${picked.provider}.`);
      }
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const handleExport = async () => {
    setFeedback('');
    try {
      const res = await exportSaarOutput({
        title,
        content,
        format: exportFormat,
        provider: activeProvider,
      });
      setFeedback(`Saved "${res.fileName}" to ${res.provider}.`);
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const handleSavePrivateDraft = async () => {
    setFeedback('');
    try {
      const draft = await saveSaarPrivateDraft({
        id: itemId,
        title,
        stage,
        content,
        format: 'md',
      });
      setPrivateDraft(draft);
      setFeedback('Saved to your Private Draft workspace. Ready to publish when finalized.');
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const handlePublishToShared = async () => {
    setFeedback('');
    try {
      if (!sharedFolderId.trim()) {
        throw new Error('Enter the Shared Folder ID (Google Drive or OneDrive) before publishing.');
      }
      const draftToPublish =
        privateDraft ||
        (await saveSaarPrivateDraft({ id: itemId, title, stage, content, format: 'md' }));

      const published = await publishSaarDraftToShared(
        draftToPublish,
        content,
        sharedFolderId.trim(),
        activeProvider
      );
      setPrivateDraft(published);
      setFeedback(`Published "${published.fileName}" to Shared Folder.`);
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  return (
    <div
      style={{
        display: 'grid',
        gap: '0.65rem',
        padding: '0.85rem',
        border: '1px solid #d6cfc7',
        borderRadius: '10px',
        background: '#fcfaf7',
      }}
    >
      {/* Uniform Open / Export Row */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <button type="button" onClick={handleOpenFromDrive}>
          Open from Drive
        </button>

        <select
          value={exportFormat}
          onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
          aria-label="Export format"
        >
          <option value="md">Markdown (.md)</option>
          <option value="pdf">PDF Document (.pdf)</option>
          <option value="docx">Word Document (.docx)</option>
          <option value="txt">Plain Text (.txt)</option>
          <option value="json">Structured JSON (.json)</option>
        </select>

        <button type="button" onClick={handleExport}>
          Save / Export
        </button>
      </div>

      {/* Private Draft -> 1-Tap Publish to Shared Folder (Manan & Manthan) */}
      {(stage === 'manan' || stage === 'manthan') && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.5rem',
            alignItems: 'center',
            borderTop: '1px solid #ebe4dc',
            paddingTop: '0.65rem',
          }}
        >
          <button type="button" onClick={handleSavePrivateDraft}>
            Save Private Draft
          </button>
          <input
            type="text"
            placeholder="Shared Folder ID"
            value={sharedFolderId}
            onChange={(e) => setSharedFolderId(e.target.value)}
            style={{ padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid #c7bdb2' }}
          />
          <button type="button" onClick={handlePublishToShared}>
            1-Tap Publish to Shared Folder
          </button>
        </div>
      )}

      {feedback && <small style={{ color: '#2e5a36', fontWeight: 500 }}>{feedback}</small>}
    </div>
  );
};

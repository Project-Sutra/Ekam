import React, { useEffect, useState } from 'react';
import './saarTheme.css';
import { CommonCloudVault } from '../common/cloudVault';
import { exportArtifactFormatted, ExportFormat } from '../common/exportFormats';
import {
  ByokKeys,
  clearVaultState,
  deleteAudioFileFromDisk,
  EMPTY_VAULT_STATE,
  loadByokKeys,
  loadVaultState,
  resolveAudioPlaybackUrl,
  saveByokKeys,
  saveVaultState
} from '../common/localStore';
import { CommonProviderClient } from '../common/providerClient';
import {
  buildMindmapTree,
  exportFreeMindMm,
  exportOpml,
  exportSutramandalJson,
  saveAndShareMindmapFile
} from '../export/mindmapExporter';
import { validateAudioFile } from '../ingest/audioGuard';
import { ingestPdfOrTextFile, ingestUploadedAudioFile } from '../ingest/mediaIngestor';
import {
  cancelInAppRecording,
  pauseInAppRecording,
  resumeInAppRecording,
  startInAppRecording,
  stopAndSaveInAppRecording
} from '../ingest/voiceRecorder';
import { MockKshanaClipSource } from '../kshana/mockClips';
import { runMannanSynthesis } from '../mannan/mannanEngine';
import { runLiveNotebookMix } from '../mannan/notebookMixer';
import { DiarizedShrutiArtifact, runShruti, WhisperModelSize } from '../shruti/shrutiEngine';
import { applySpeakerMap, extractSpeakersFromTranscript } from '../shruti/speakerUtils';
import { runSmaran } from '../smaran/smaranEngine';
import {
  AudioRecordItem,
  LadderTier,
  MannanSynthesis,
  ModelFamily,
  PdfSourceItem,
  PostureMode,
  SaarVaultState,
  ShrutiArtifact,
  SmaranArtifact
} from '../types/saar';
import { FolioReader, FolioRunItem, FolioSheet } from './FolioReader';
import { useFormFactor } from './useFormFactor';

const mockSource = new MockKshanaClipSource();
const cloudVault = new CommonCloudVault();
const providerClient = new CommonProviderClient();

type ActiveTab = 'vault' | 'mixer' | 'settings';
type RunMode = 'shruti_only' | 'shruti_smaran' | 'all_3';
type CaptureMode = 'record' | 'import';

function getCodecBadge(audio?: AudioRecordItem): string {
  if (!audio) return 'IDLE';
  const ext = audio.title.split('.').pop()?.toUpperCase();
  if (ext && ext.length <= 4 && ext !== audio.title.toUpperCase()) return ext;
  const mime = (audio.mimeType || '').toLowerCase();
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('aac')) return 'AAC';
  if (mime.includes('ogg')) return 'OGG';
  if (mime.includes('webm')) return 'WEBM';
  return 'PCM';
}

export const SaarApp: React.FC = () => {
  const formFactor = useFormFactor();
  const [activeTab, setActiveTab] = useState<ActiveTab>('vault');
  const [captureMode, setCaptureMode] = useState<CaptureMode>('record');
  const [activeSheet, setActiveSheet] = useState<FolioSheet>('shruti');
  const [vault, setVault] = useState<SaarVaultState>(EMPTY_VAULT_STATE);
  const [keys, setKeys] = useState<ByokKeys>({ googleApiKey: '', sarvamApiKey: '' });
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [showPlayer, setShowPlayer] = useState<boolean>(false);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [recSeconds, setRecSeconds] = useState<number>(0);
  const [tier, setTier] = useState<LadderTier>(2);
  const [posture, setPosture] = useState<PostureMode>('swayam');
  const [family, setFamily] = useState<ModelFamily>('sarvam');
  const [languageHint, setLanguageHint] = useState<string>('auto');
  const [whisperModel, setWhisperModel] = useState<WhisperModelSize>('base');
  const [vyakhyaDiarize, setVyakhyaDiarize] = useState<boolean>(false);
  const [mixMode, setMixMode] = useState<'new' | 'existing'>('new');
  const [targetMannanId, setTargetMannanId] = useState<string>('');
  const [runMode, setRunMode] = useState<RunMode>('shruti_only');
  const [isMixing, setIsMixing] = useState<boolean>(false);
  const [selectedShrutiIds, setSelectedShrutiIds] = useState<string[]>([]);
  const [selectedSmaranIds, setSelectedSmaranIds] = useState<string[]>([]);
  const [selectedPdfIds, setSelectedPdfIds] = useState<string[]>([]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string>('READY — Flip lever to REC or IMPORT.');

  useEffect(() => {
    loadVaultState().then((loaded) => {
      setVault(loaded);
      if (loaded.audios[0]) setSelectedAudioId(loaded.audios[0].id);
      if (loaded.mannans[0]) setTargetMannanId(loaded.mannans[0].id);
    });
    loadByokKeys().then((loadedKeys) => {
      setKeys(loadedKeys);
    });
  }, []);

  useEffect(() => {
    setShowPlayer(false);
    setPlaybackUrl(null);
  }, [selectedAudioId]);

  useEffect(() => {
    if (recState !== 'recording') return;
    const timer = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recState]);

  function formatTimer(totalSec: number): string {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function cycleRunMode() {
    setRunMode((prev) =>
      prev === 'shruti_only' ? 'shruti_smaran' : prev === 'shruti_smaran' ? 'all_3' : 'shruti_only'
    );
  }

  function knobRotationDeg(): number {
    if (runMode === 'shruti_only') return -42;
    if (runMode === 'shruti_smaran') return 0;
    return 42;
  }

  async function handleStartRecording() {
    try {
      await startInAppRecording();
      setRecSeconds(0);
      setRecState('recording');
      setStatusNote(`REC LIVE · ${posture.toUpperCase()} · Capturing audio...`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Unable to start recording'}`);
    }
  }

  async function handlePauseResumeRecording() {
    try {
      if (recState === 'recording') {
        await pauseInAppRecording();
        setRecState('paused');
        setStatusNote('REC PAUSED.');
      } else if (recState === 'paused') {
        await resumeInAppRecording();
        setRecState('recording');
        setStatusNote(`REC LIVE · ${posture.toUpperCase()} · Capturing audio...`);
      }
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Pause/resume failed'}`);
    }
  }

  async function handleStopAndSaveRecording() {
    try {
      setStatusNote('SAVING RECORDING...');
      const item = await stopAndSaveInAppRecording(posture);
      setRecState('idle');
      setRecSeconds(0);
      const next: SaarVaultState = { ...vault, audios: [item, ...vault.audios] };
      setSelectedAudioId(item.id);
      await persist(
        next,
        `SAVED "${item.title}" — Ready for ${
          runMode === 'shruti_only' ? 'Shruti' : runMode === 'shruti_smaran' ? 'Shruti + Smaran' : 'Full Mannan'
        }.`
      );
    } catch (err) {
      setRecState('idle');
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Failed to save recording'}`);
    }
  }

  async function handleCancelRecording() {
    await cancelInAppRecording();
    setRecState('idle');
    setRecSeconds(0);
    setStatusNote('RECORDING CANCELLED.');
  }

  function getActiveApiKey(): string {
    if (family === 'sarvam') return keys.sarvamApiKey.trim();
    if (family === 'google') return keys.googleApiKey.trim();
    return keys.googleApiKey.trim();
  }

  async function handleSaveKeys() {
    await saveByokKeys(keys);
    setStatusNote('API KEYS SAVED LOCALLY.');
    setActiveTab('vault');
  }

  async function persist(next: SaarVaultState, note?: string) {
    try {
      setVault(next);
      await saveVaultState(next);
      if (note) setStatusNote(note);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Save failed'}`);
    }
  }

  async function handleClearVault() {
    await clearVaultState();
    setVault({ ...EMPTY_VAULT_STATE });
    setSelectedAudioId('');
    setTargetMannanId('');
    setSelectedShrutiIds([]);
    setSelectedSmaranIds([]);
    setSelectedPdfIds([]);
    setShowPlayer(false);
    setPlaybackUrl(null);
    setStatusNote('VAULT CLEARED.');
  }

  async function handleDeleteAudio(audio: AudioRecordItem) {
    await deleteAudioFileFromDisk(audio.storagePath);
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.filter((a) => a.id !== audio.id),
      shrutis: vault.shrutis.filter((s) => s.audioId !== audio.id),
      smarans: vault.smarans.filter((s) => s.audioId !== audio.id)
    };
    if (selectedAudioId === audio.id) {
      setSelectedAudioId(next.audios[0]?.id || '');
    }
    setSelectedShrutiIds((prev) =>
      prev.filter((id) => !vault.shrutis.some((s) => s.id === id && s.audioId === audio.id))
    );
    await persist(next, `DELETED "${audio.title}".`);
  }

  async function handleDeletePdf(pdfId: string) {
    const next: SaarVaultState = {
      ...vault,
      pdfs: vault.pdfs.filter((p) => p.id !== pdfId)
    };
    setSelectedPdfIds((prev) => prev.filter((id) => id !== pdfId));
    await persist(next, 'DELETED DOCUMENT.');
  }

  async function handleDeleteMannan(mannanId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      mannans: vault.mannans.filter((m) => m.id !== mannanId)
    };
    if (targetMannanId === mannanId) {
      setTargetMannanId(next.mannans[0]?.id || '');
    }
    await persist(next, 'DELETED MANNAN SYNTHESIS.');
  }

  async function handleToggleListen(audio: AudioRecordItem) {
    if (showPlayer) {
      setShowPlayer(false);
      return;
    }
    const url = await resolveAudioPlaybackUrl(audio);
    if (!url) {
      setStatusNote('Audio file unavailable for playback.');
      return;
    }
    setPlaybackUrl(url);
    setShowPlayer(true);
  }

  async function handleCopyText(label: string, text: string) {
    setOpenMenuId(null);
    try {
      await navigator.clipboard.writeText(text);
      setStatusNote(`COPIED ${label.toUpperCase()} TO CLIPBOARD.`);
    } catch {
      setStatusNote('Copy unavailable — long-press text to copy.');
    }
  }

  async function handleFormattedExport(title: string, text: string, format: ExportFormat) {
    setOpenMenuId(null);
    try {
      const msg = await exportArtifactFormatted(title, text, format);
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Export failed'}`);
    }
  }

  async function handleMindmapExport(
    title: string,
    text: string,
    stage: FolioSheet,
    kind: 'mm' | 'opml' | 'sutramandal'
  ) {
    setOpenMenuId(null);
    try {
      const doc = buildMindmapTree(title, text, stage);
      let msg = '';
      if (kind === 'mm') {
        msg = await saveAndShareMindmapFile(`${title}.mm`, exportFreeMindMm(doc), 'application/xml');
      } else if (kind === 'opml') {
        msg = await saveAndShareMindmapFile(`${title}.opml`, exportOpml(doc), 'text/x-opml');
      } else {
        msg = await saveAndShareMindmapFile(`${title}.sutramandal.json`, exportSutramandalJson(doc), 'application/json');
      }
      setStatusNote(msg.toUpperCase());
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Mindmap export failed'}`);
    }
  }

  async function handleRenameAudio(audio: AudioRecordItem) {
    const nextName = window.prompt('Rename recording:', audio.title);
    if (!nextName || !nextName.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      audios: vault.audios.map((a) => (a.id === audio.id ? { ...a, title: nextName.trim() } : a))
    };
    await persist(next, `RENAMED TO "${nextName.trim()}".`);
  }

  async function handleRenameShruti(shruti: ShrutiArtifact) {
    setOpenMenuId(null);
    const nextLabel = window.prompt('Rename Shruti run label:', shruti.engineUsed);
    if (!nextLabel || !nextLabel.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.map((s) =>
        s.id === shruti.id ? { ...s, engineUsed: nextLabel.trim() } : s
      )
    };
    await persist(next, `RENAMED SHRUTI TO "${nextLabel.trim()}".`);
  }

  async function handleDeleteShruti(shrutiId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.filter((s) => s.id !== shrutiId)
    };
    setSelectedShrutiIds((prev) => prev.filter((id) => id !== shrutiId));
    await persist(next, 'DELETED SHRUTI RUN.');
  }

  async function handleRenameSmaran(smaran: SmaranArtifact) {
    setOpenMenuId(null);
    const nextTitle = window.prompt('Rename Smaran reflection:', smaran.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      smarans: vault.smarans.map((s) =>
        s.id === smaran.id ? { ...s, title: nextTitle.trim() } : s
      )
    };
    await persist(next, `RENAMED SMARAN TO "${nextTitle.trim()}".`);
  }

  async function handleDeleteSmaran(smaranId: string) {
    setOpenMenuId(null);
    const next: SaarVaultState = {
      ...vault,
      smarans: vault.smarans.filter((s) => s.id !== smaranId)
    };
    setSelectedSmaranIds((prev) => prev.filter((id) => id !== smaranId));
    await persist(next, 'DELETED SMARAN.');
  }

  async function handleRenameMannan(mannan: MannanSynthesis) {
    setOpenMenuId(null);
    const nextTitle = window.prompt('Rename Mannan synthesis:', mannan.title);
    if (!nextTitle || !nextTitle.trim()) return;
    const next: SaarVaultState = {
      ...vault,
      mannans: vault.mannans.map((m) =>
        m.id === mannan.id ? { ...m, title: nextTitle.trim() } : m
      )
    };
    await persist(next, `RENAMED MANNAN TO "${nextTitle.trim()}".`);
  }

  function resolveShrutiTranscript(sh: ShrutiArtifact): string {
    const map = (sh as DiarizedShrutiArtifact).speakerMap;
    return applySpeakerMap(sh.transcript, map);
  }

  async function handleRenameSpeaker(shruti: ShrutiArtifact, rawSpeaker: string) {
    const currentMap = { ...((shruti as DiarizedShrutiArtifact).speakerMap || {}) };
    const existingName = currentMap[rawSpeaker] || '';
    const nextName = window.prompt(
      `Assign name for ${rawSpeaker} (leave blank to reset):`,
      existingName
    );
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (trimmed) {
      currentMap[rawSpeaker] = trimmed;
    } else {
      delete currentMap[rawSpeaker];
    }
    const next: SaarVaultState = {
      ...vault,
      shrutis: vault.shrutis.map((s) =>
        s.id === shruti.id ? ({ ...s, speakerMap: currentMap } as DiarizedShrutiArtifact) : s
      )
    };
    await persist(
      next,
      trimmed ? `MAPPED ${rawSpeaker.toUpperCase()} → ${trimmed.toUpperCase()}.` : `RESET ${rawSpeaker.toUpperCase()}.`
    );
  }

  async function handleRunSmaranFromShruti(shruti: ShrutiArtifact, audio: AudioRecordItem) {
    setOpenMenuId(null);
    if (isProcessing) return;
    const isOfflineWhisper = family === 'local_llama';
    const effectiveTier: LadderTier = isOfflineWhisper ? 1 : tier;
    const apiKey = isOfflineWhisper ? '' : getActiveApiKey();

    if (effectiveTier === 2 && !apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${family.toUpperCase()} API key in Settings.`);
      return;
    }

    setIsProcessing(true);
    try {
      setStatusNote(`SMARAN: Structuring from ${shruti.engineUsed}...`);
      const resolvedShruti: ShrutiArtifact = {
        ...shruti,
        transcript: resolveShrutiTranscript(shruti)
      };
      const smaran: SmaranArtifact = await runSmaran(
        resolvedShruti,
        {
          tier: effectiveTier,
          posture: audio.posture,
          providerConfig: { family, modelId: 'default', apiKey }
        },
        providerClient
      );
      const taggedSmaran: SmaranArtifact = {
        ...smaran,
        title: `${audio.title} · ${family === 'local_llama' ? 'Offline' : family}`
      };
      const next: SaarVaultState = {
        ...vault,
        smarans: [taggedSmaran, ...vault.smarans]
      };
      setActiveSheet('smaran');
      await persist(next, `CREATED SMARAN FROM "${shruti.engineUsed}".`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Smaran failed'}`);
    } finally {
      setIsProcessing(false);
    }
  }

  function addSimulatedClip(clipId: string) {
    const rec = mockSource.importClipAsAudioRecord(clipId, posture);
    if (!rec) return;
    const next: SaarVaultState = { ...vault, audios: [rec, ...vault.audios] };
    setSelectedAudioId(rec.id);
    persist(next, `IMPORTED KSHAN CLIP: ${rec.title}`);
  }

  // Strictly guarded audio import: hard-blocks .mp3, .off, empty/corrupt, silence, and music/non-voice
  async function onAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setStatusNote(`VALIDATING "${file.name}"...`);
      const guard = await validateAudioFile(file);
      if (!guard.ok) {
        setStatusNote(`Error: ${guard.reason || 'Audio file rejected.'}`);
        return;
      }

      setStatusNote(`IMPORTING "${file.name}" (${Math.round(file.size / 1024)} KB)...`);
      const item = await ingestUploadedAudioFile(file, { posture, sourceKind: 'upload' });
      const next: SaarVaultState = { ...vault, audios: [item, ...vault.audios] };
      setSelectedAudioId(item.id);
      setActiveTab('vault');
      await persist(next, `IMPORTED "${item.title}" — Voice verified. Ready to process.`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Upload failed safely'}`);
    }
  }

  async function onPdfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setStatusNote(`EXTRACTING TEXT FROM "${file.name}"...`);
      const pdf = await ingestPdfOrTextFile(file);
      const charCount = pdf.extractedText.trim().length;
      const next: SaarVaultState = { ...vault, pdfs: [pdf, ...vault.pdfs] };
      await persist(
        next,
        charCount > 0
          ? `ADDED "${pdf.fileName}" (${charCount.toLocaleString()} chars extracted).`
          : `Error: "${pdf.fileName}" extracted 0 characters.`
      );
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Failed to read document'}`);
    }
  }

  async function processSelectedAudio() {
    const audio = vault.audios.find((a) => a.id === selectedAudioId);
    if (!audio || isProcessing) return;

    const isOfflineWhisper = family === 'local_llama';
    const effectiveTier: LadderTier = isOfflineWhisper ? 1 : tier;
    const apiKey = isOfflineWhisper ? '' : getActiveApiKey();

    if (effectiveTier === 2 && !apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${family.toUpperCase()} API key in Settings.`);
      return;
    }

    setIsProcessing(true);
    try {
      const enableDiarization =
        audio.posture === 'samwad' || (audio.posture === 'vyakhya' && vyakhyaDiarize);
      const shruti: ShrutiArtifact = await runShruti(audio, {
        tier: effectiveTier,
        family,
        apiKey,
        languageHint,
        whisperModel,
        enableDiarization,
        onProgress: (msg) => setStatusNote(msg)
      });

      let nextSmarans = vault.smarans;
      let nextMannans = vault.mannans;

      if (runMode === 'shruti_smaran' || runMode === 'all_3') {
        setStatusNote(`SMARAN: Structuring reflection (${audio.posture})...`);
        const smaran: SmaranArtifact = await runSmaran(
          shruti,
          {
            tier: effectiveTier,
            posture: audio.posture,
            providerConfig: { family, modelId: 'default', apiKey }
          },
          providerClient
        );
        const taggedSmaran: SmaranArtifact = {
          ...smaran,
          title: `${audio.title} · ${family === 'local_llama' ? 'Offline' : family}`
        };
        nextSmarans = [taggedSmaran, ...vault.smarans];

        if (runMode === 'all_3') {
          setStatusNote('MANNAN: Synthesizing essence...');
          const mannan: MannanSynthesis = await runMannanSynthesis(
            [taggedSmaran],
            {
              tier: effectiveTier,
              intent: 'digest',
              providerConfig: { family, modelId: 'default', apiKey }
            },
            providerClient
          );
          nextMannans = [mannan, ...vault.mannans];
          setTargetMannanId(mannan.id);
        }
      }

      const next: SaarVaultState = {
        ...vault,
        shrutis: [shruti, ...vault.shrutis],
        smarans: nextSmarans,
        mannans: nextMannans
      };
      setActiveSheet(runMode === 'all_3' ? 'mannan' : runMode === 'shruti_smaran' ? 'smaran' : 'shruti');
      await persist(next, `DONE · "${audio.title}" via ${shruti.engineUsed}.`);
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Processing failed'}`);
    } finally {
      setIsProcessing(false);
    }
  }

  async function runNotebookMix() {
    if (isMixing) return;
    const chosenShrutis = vault.shrutis
      .filter((s) => selectedShrutiIds.includes(s.id))
      .map((s) => ({ ...s, transcript: resolveShrutiTranscript(s) }));
    const chosenSmarans = vault.smarans.filter((s) => selectedSmaranIds.includes(s.id));
    const chosenPdfs = vault.pdfs.filter((p) => selectedPdfIds.includes(p.id));

    if (chosenShrutis.length + chosenSmarans.length + chosenPdfs.length === 0) {
      setStatusNote('Error: Select at least one Shruti, Smaran, or Document to mix.');
      return;
    }

    const isOffline = family === 'local_llama';
    const effectiveTier: LadderTier = isOffline ? 1 : tier;
    const apiKey = isOffline ? '' : getActiveApiKey();

    if (effectiveTier === 2 && !apiKey) {
      setActiveTab('settings');
      setStatusNote(`Error: Enter your ${family.toUpperCase()} API key in Settings.`);
      return;
    }

    const existing = vault.mannans.find((m) => m.id === targetMannanId);
    setIsMixing(true);
    try {
      setStatusNote(
        effectiveTier === 2
          ? `MANNAN MIXER (${family.toUpperCase()}): ${mixMode === 'existing' && existing ? 'Merging into' : 'Synthesizing'} ${chosenShrutis.length} Shruti · ${chosenSmarans.length} Smaran · ${chosenPdfs.length} PDF...`
          : 'MANNAN MIXER: Bundling offline sources...'
      );

      const mixed = await runLiveNotebookMix(
        {
          tier: effectiveTier,
          targetMode: mixMode,
          existingMannan: existing,
          audios: [],
          shrutis: chosenShrutis,
          smarans: chosenSmarans,
          pdfs: chosenPdfs,
          providerConfig: { family, modelId: 'default', apiKey }
        },
        providerClient
      );

      const nextMannans =
        mixMode === 'existing' && existing
          ? vault.mannans.map((m) => (m.id === existing.id ? mixed : m))
          : [mixed, ...vault.mannans];

      setTargetMannanId(mixed.id);
      await persist(
        { ...vault, mannans: nextMannans },
        `${mixMode === 'existing' && existing ? 'MERGED' : 'CREATED'} MANNAN: ${mixed.title}`
      );
    } catch (err) {
      setStatusNote(`Error: ${err instanceof Error ? err.message : 'Mannan mix failed'}`);
    } finally {
      setIsMixing(false);
    }
  }

  async function syncCloudHook() {
    const res = await cloudVault.pushSnapshot(vault);
    setStatusNote(res.message);
  }

  const isError = statusNote.toLowerCase().includes('error');
  const activeAudio: AudioRecordItem | undefined = vault.audios.find((a) => a.id === selectedAudioId);
  const audioShrutis = vault.shrutis.filter((s) => s.audioId === selectedAudioId);
  const audioSmarans = vault.smarans.filter((s) => s.audioId === selectedAudioId);
  const audioMannans = vault.mannans.filter((m) => m.sourceAudioIds.includes(selectedAudioId));

  const providerLabel =
    family === 'sarvam' ? 'SARVAM' : family === 'google' ? 'GEMINI' : 'WHISPER';

  function renderExportMenu(menuKey: string, title: string, content: string, stage: FolioSheet) {
    if (openMenuId !== menuKey) return null;
    return (
      <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'txt')}>
          <span>Plain Text</span>
          <small>.TXT</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'docx')}>
          <span>Word Document</span>
          <small>.DOCX</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleFormattedExport(title, content, 'pdf')}>
          <span>PDF Document</span>
          <small>.PDF</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleMindmapExport(title, content, stage, 'mm')}>
          <span>FreeMind Map</span>
          <small>.MM</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleMindmapExport(title, content, stage, 'opml')}>
          <span>OPML Outline</span>
          <small>.OPML</small>
        </button>
        <button className="saar-menu-item" onClick={() => handleMindmapExport(title, content, stage, 'sutramandal')}>
          <span>Sutramandal Map</span>
          <small>.JSON</small>
        </button>
      </div>
    );
  }

  const shrutiFolioRuns: FolioRunItem[] = activeAudio
    ? audioShrutis.map((sh) => {
        const expKey = `exp_sh_${sh.id}`;
        const moreKey = `more_sh_${sh.id}`;
        const resolvedText = resolveShrutiTranscript(sh);
        const speakers = extractSpeakersFromTranscript(sh.transcript);
        const speakerMap = (sh as DiarizedShrutiArtifact).speakerMap || {};
        return {
          id: sh.id,
          label: sh.engineUsed,
          text: resolvedText,
          speakerRoster:
            speakers.length > 0 ? (
              <div className="saar-speaker-bar" aria-label="Samwad Speakers">
                <span className="saar-speaker-label">Speakers:</span>
                {speakers.map((sp) => {
                  const mapped = speakerMap[sp]?.trim();
                  return (
                    <button
                      key={sp}
                      type="button"
                      className={`saar-speaker-chip ${mapped ? 'is-named' : ''}`}
                      onClick={() => handleRenameSpeaker(sh, sp)}
                      title={`Tap to assign a name to ${sp}`}
                    >
                      <span>{mapped ? `${mapped} (${sp})` : sp}</span>
                      <span>✎</span>
                    </button>
                  );
                })}
              </div>
            ) : undefined,
          actions: (
            <>
              <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Shruti', resolvedText)}>
                Copy
              </button>
              <div className="saar-menu-wrap">
                <button
                  className="saar-btn saar-btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuId(openMenuId === expKey ? null : expKey);
                  }}
                >
                  Export ▾
                </button>
                {renderExportMenu(expKey, `Shruti_${sh.engineUsed}_${activeAudio.title}`, resolvedText, 'shruti')}
              </div>
              <div className="saar-menu-wrap">
                <button
                  className="saar-btn saar-btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuId(openMenuId === moreKey ? null : moreKey);
                  }}
                >
                  ⋯
                </button>
                {openMenuId === moreKey && (
                  <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="saar-menu-item"
                      onClick={() => handleRunSmaranFromShruti(sh, activeAudio)}
                      disabled={isProcessing}
                    >
                      <span>+ Run Smaran</span>
                    </button>
                    <button className="saar-menu-item" onClick={() => handleRenameShruti(sh)}>
                      <span>Rename Label</span>
                    </button>
                    <button className="saar-menu-item danger" onClick={() => handleDeleteShruti(sh.id)}>
                      <span>Delete Run</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )
        };
      })
    : [];

  const smaranFolioRuns: FolioRunItem[] = audioSmarans.map((sm) => {
    const expKey = `exp_sm_${sm.id}`;
    const moreKey = `more_sm_${sm.id}`;
    return {
      id: sm.id,
      label: sm.title,
      text: sm.summary,
      actions: (
        <>
          <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Smaran', sm.summary)}>
            Copy
          </button>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === expKey ? null : expKey);
              }}
            >
              Export ▾
            </button>
            {renderExportMenu(expKey, sm.title, sm.summary, 'smaran')}
          </div>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === moreKey ? null : moreKey);
              }}
            >
              ⋯
            </button>
            {openMenuId === moreKey && (
              <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                <button className="saar-menu-item" onClick={() => handleRenameSmaran(sm)}>
                  <span>Rename</span>
                </button>
                <button className="saar-menu-item danger" onClick={() => handleDeleteSmaran(sm.id)}>
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        </>
      )
    };
  });

  const mannanFolioRuns: FolioRunItem[] = audioMannans.map((mn) => {
    const expKey = `exp_mn_v_${mn.id}`;
    return {
      id: mn.id,
      label: mn.title,
      text: mn.bodyMarkdown,
      actions: (
        <>
          <button className="saar-btn saar-btn-sm" onClick={() => handleCopyText('Mannan', mn.bodyMarkdown)}>
            Copy
          </button>
          <div className="saar-menu-wrap">
            <button
              className="saar-btn saar-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === expKey ? null : expKey);
              }}
            >
              Export ▾
            </button>
            {renderExportMenu(expKey, mn.title, mn.bodyMarkdown, 'mannan')}
          </div>
        </>
      )
    };
  });

  return (
    <div
      className="saar-shell"
      data-form-factor={formFactor}
      onClick={() => openMenuId && setOpenMenuId(null)}
    >
      <header className="saar-topbar">
        <div className="saar-brand">
          <div className="saar-bindu" aria-hidden="true">
            <div className="saar-bindu-dot" />
          </div>
          <div>
            <h1 className="saar-title">Saar</h1>
            <p className="saar-subtitle">Shruti · Smaran · Mannan</p>
          </div>
        </div>

        <div className="saar-topbar-right">
          <nav className="saar-nav" aria-label="Saar Sections">
            <button
              className={`saar-nav-btn ${activeTab === 'vault' ? 'active' : ''}`}
              onClick={() => setActiveTab('vault')}
            >
              Vault ({vault.audios.length})
            </button>
            <button
              className={`saar-nav-btn ${activeTab === 'mixer' ? 'active' : ''}`}
              onClick={() => setActiveTab('mixer')}
            >
              Mixer ({vault.mannans.length})
            </button>
            <button
              className={`saar-nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
            >
              Keys
            </button>
          </nav>

          <div className="saar-braun-matrix" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, i) => (
              <span key={i} />
            ))}
          </div>
        </div>
      </header>

      {activeTab === 'vault' && (
        <div className="saar-atelier">
          {/* LEFT / TOP: Braun-Inspired Instrument Deck + Tape Archive */}
          <aside className="saar-deck">
            <div className="saar-aperture">
              <div className="saar-aperture-top">
                <span>
                  {getCodecBadge(activeAudio)}
                  {activeAudio ? ` · ${Math.round(activeAudio.sizeBytes / 1024)}KB` : ''} · {providerLabel}
                </span>
                <div className="saar-leds">
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioShrutis.length > 0 ? 'on' : ''}`} />
                    SHR
                  </span>
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioSmarans.length > 0 ? 'on' : ''}`} />
                    SMR
                  </span>
                  <span className="saar-led-item">
                    <i className={`saar-led-dot ${audioMannans.length > 0 ? 'on' : ''}`} />
                    MNN
                  </span>
                </div>
              </div>

              <div className={`saar-aperture-stream ${isError ? 'error' : ''}`}>
                <span>
                  {recState !== 'idle'
                    ? `${recState === 'paused' ? 'PAUSED' : 'REC'} ${formatTimer(recSeconds)} · ${posture.toUpperCase()}`
                    : statusNote}
                </span>
                {(recState === 'recording' || isProcessing) && (
                  <span className="saar-vu" aria-hidden="true">
                    <span /><span /><span /><span />
                  </span>
                )}
              </div>
            </div>

            {/* 3-Detent Rotary Knob + 2-Position Record/Import Flip Lever */}
            <div className="saar-instrument-row">
              <div className="saar-dial-wrap">
                <div className="saar-dial-labels">
                  <span
                    className={`saar-dial-label ${runMode === 'shruti_only' ? 'active' : ''}`}
                    onClick={() => setRunMode('shruti_only')}
                  >
                    SHR
                  </span>
                  <span
                    className={`saar-dial-label ${runMode === 'shruti_smaran' ? 'active' : ''}`}
                    onClick={() => setRunMode('shruti_smaran')}
                  >
                    SMR
                  </span>
                  <span
                    className={`saar-dial-label ${runMode === 'all_3' ? 'active' : ''}`}
                    onClick={() => setRunMode('all_3')}
                  >
                    MNN
                  </span>
                </div>
                <button
                  type="button"
                  className="saar-knob"
                  style={{ transform: `rotate(${knobRotationDeg()}deg)` }}
                  onClick={cycleRunMode}
                  title="Tap to switch Shruti / Smaran / Mannan depth"
                  aria-label="Distillation depth knob"
                />
                <span className="saar-knob-caption">
                  {runMode === 'shruti_only'
                    ? 'Shruti Only'
                    : runMode === 'shruti_smaran'
                    ? 'Shruti + Smaran'
                    : 'All 3 Stages'}
                </span>
              </div>

              <div className="saar-actions-col">
                {recState === 'idle' ? (
                  <div className="saar-lever-row">
                    <div
                      className="saar-lever-switch"
                      data-pos={captureMode}
                      role="switch"
                      aria-checked={captureMode === 'import'}
                      aria-label="Toggle between Record and Import"
                      onClick={() =>
                        setCaptureMode((m) => (m === 'record' ? 'import' : 'record'))
                      }
                    >
                      <div className="saar-lever-track">
                        <div className="saar-lever-stalk" />
                      </div>
                      <div className="saar-lever-labels">
                        <span className={captureMode === 'record' ? 'is-selected' : ''}>REC</span>
                        <span className={captureMode === 'import' ? 'is-selected' : ''}>IMP</span>
                      </div>
                    </div>

                    {captureMode === 'record' ? (
                      <button
                        className="saar-btn saar-btn-terracotta"
                        style={{ flex: 1 }}
                        onClick={handleStartRecording}
                      >
                        ● Record
                      </button>
                    ) : (
                      <label className="saar-btn saar-btn-terracotta" style={{ flex: 1 }}>
                        + Import Voice
                        <input
                          type="file"
                          accept=".wav,.m4a,.aac,.ogg,.webm,.flac,audio/wav,audio/mp4,audio/aac,audio/ogg,audio/webm,audio/flac"
                          className="saar-file-input"
                          onChange={onAudioUpload}
                        />
                      </label>
                    )}
                  </div>
                ) : (
                  <div className="saar-capture-pair">
                    <button className="saar-btn saar-btn-terracotta" onClick={handleStopAndSaveRecording}>
                      ■ Save
                    </button>
                    <button className="saar-btn" onClick={handlePauseResumeRecording}>
                      {recState === 'paused' ? 'Resume' : 'Pause'}
                    </button>
                  </div>
                )}

                <button
                  className="saar-btn"
                  onClick={recState !== 'idle' ? handleCancelRecording : processSelectedAudio}
                  disabled={recState === 'idle' && (!activeAudio || isProcessing)}
                >
                  {recState !== 'idle'
                    ? 'Cancel Recording'
                    : isProcessing
                    ? 'Distilling...'
                    : 'Run Active Tape'}
                </button>
              </div>
            </div>

            {/* Flush 3-Way Metallic Rocker (Provider) */}
            <div className="saar-rocker-group">
              <div className="saar-rocker" role="group" aria-label="AI Engine">
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'sarvam' ? 'active' : ''}`}
                  onClick={() => setFamily('sarvam')}
                >
                  Sarvam
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'google' ? 'active' : ''}`}
                  onClick={() => setFamily('google')}
                >
                  Gemini
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'local_llama' ? 'active' : ''}`}
                  onClick={() => setFamily('local_llama')}
                >
                  Whisper
                </button>
              </div>

              <div className="saar-meta-strip">
                <label>
                  LANG:{' '}
                  <select
                    className="saar-inline-select"
                    value={languageHint}
                    onChange={(e) => setLanguageHint(e.target.value)}
                  >
                    <option value="auto">Auto / Hinglish</option>
                    <option value="en-IN">English (IN)</option>
                    <option value="hi-IN">Hindi</option>
                    <option value="mr-IN">Marathi</option>
                    <option value="ta-IN">Tamil</option>
                    <option value="te-IN">Telugu</option>
                    <option value="bn-IN">Bengali</option>
                  </select>
                </label>

                <label>
                  KSHAN:{' '}
                  <select
                    className="saar-inline-select"
                    value={posture}
                    onChange={(e) => setPosture(e.target.value as PostureMode)}
                  >
                    <option value="swayam">Swayam</option>
                    <option value="samwad">Samwad</option>
                    <option value="vyakhya">Vyakhya</option>
                  </select>
                </label>
              </div>

              {(family === 'local_llama' || posture === 'vyakhya') && (
                <div className="saar-meta-strip" style={{ paddingTop: 4 }}>
                  {family === 'local_llama' && (
                    <label>
                      WHISPER:{' '}
                      <select
                        className="saar-inline-select"
                        value={whisperModel}
                        onChange={(e) => setWhisperModel(e.target.value as WhisperModelSize)}
                      >
                        <option value="base">Base (Fast)</option>
                        <option value="small">Small (Hinglish)</option>
                      </select>
                    </label>
                  )}

                  {posture === 'vyakhya' && (
                    <label>
                      SPEAKERS:{' '}
                      <select
                        className="saar-inline-select"
                        value={vyakhyaDiarize ? 'on' : 'off'}
                        onChange={(e) => setVyakhyaDiarize(e.target.value === 'on')}
                      >
                        <option value="off">Single</option>
                        <option value="on">Multi-Speaker</option>
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* Tape Archive */}
            <div className="saar-tapes">
              <div className="saar-deck-heading">
                <span>Tape Archive ({vault.audios.length})</span>
                <div className="saar-grille" aria-hidden="true">
                  <i /><i /><i /><i /><i /><i /><i /><i />
                </div>
              </div>

              {vault.audios.length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', margin: '6px 0 0' }}>
                  No recordings yet. Flip the lever to <strong>REC</strong> or <strong>IMP</strong>.
                </p>
              ) : (
                <div className="saar-tape-list">
                  {vault.audios.map((a) => (
                    <div
                      key={a.id}
                      onClick={() => setSelectedAudioId(a.id)}
                      className={`saar-tape-item ${a.id === selectedAudioId ? 'selected' : ''}`}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="saar-tape-title">{a.title}</div>
                        <div className="saar-tape-meta">
                          {getCodecBadge(a)} · {a.posture} · {Math.round(a.sizeBytes / 1024)} KB
                        </div>
                      </div>
                      <button
                        className="saar-btn saar-btn-sm saar-btn-ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteAudio(a);
                        }}
                        title="Delete tape"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>

          {/* RIGHT / BOTTOM: 3-Sheet Folio Reader */}
          <main className="saar-paper">
            {activeAudio ? (
              <>
                <div className="saar-paper-head">
                  <div>
                    <h2 className="saar-paper-title">{activeAudio.title}</h2>
                    <div className="saar-tape-meta" style={{ marginTop: 4 }}>
                      {getCodecBadge(activeAudio)} · {Math.round(activeAudio.sizeBytes / 1024)} KB · KSHAN MODE: {activeAudio.posture.toUpperCase()}
                    </div>
                  </div>
                  <div className="saar-run-actions">
                    <button className="saar-btn saar-btn-sm" onClick={() => handleToggleListen(activeAudio)}>
                      {showPlayer ? 'Hide Audio' : 'Listen'}
                    </button>
                    <button className="saar-btn saar-btn-sm" onClick={() => handleRenameAudio(activeAudio)}>
                      Rename
                    </button>
                  </div>
                </div>

                {showPlayer && playbackUrl && (
                  <div style={{ marginBottom: 14 }}>
                    <audio controls controlsList="nodownload" src={playbackUrl} style={{ width: '100%' }} />
                  </div>
                )}

                <FolioReader
                  shrutiRuns={shrutiFolioRuns}
                  smaranRuns={smaranFolioRuns}
                  mannanRuns={mannanFolioRuns}
                  activeSheet={activeSheet}
                  onChangeSheet={setActiveSheet}
                  formFactor={formFactor}
                />
              </>
            ) : (
              <div style={{ padding: '24px 0', color: 'var(--ink-muted)' }}>
                <h2 className="saar-paper-title" style={{ marginBottom: 8 }}>Ready for Distillation</h2>
                <p className="saar-prose" style={{ color: 'var(--ink-muted)' }}>
                  Flip the lever on the instrument deck to record a voice note or import a compliant voice clip to begin.
                </p>
              </div>
            )}
          </main>
        </div>
      )}

      {activeTab === 'mixer' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="saar-deck">
            <div className="saar-aperture" style={{ marginBottom: 12 }}>
              <div className="saar-aperture-top">
                <span>MANNAN MIXER · {providerLabel}</span>
                <span>
                  {selectedShrutiIds.length} SHR · {selectedSmaranIds.length} SMR · {selectedPdfIds.length} PDF
                </span>
              </div>
              <div className={`saar-aperture-stream ${isError ? 'error' : ''}`}>
                <span>{statusNote}</span>
                {isMixing && (
                  <span className="saar-vu" aria-hidden="true">
                    <span /><span /><span /><span />
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, alignItems: 'center' }}>
              <div className="saar-rocker" role="group" aria-label="Mixer AI Engine">
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'sarvam' ? 'active' : ''}`}
                  onClick={() => setFamily('sarvam')}
                >
                  Sarvam 105B
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'google' ? 'active' : ''}`}
                  onClick={() => setFamily('google')}
                >
                  Gemini
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${family === 'local_llama' ? 'active' : ''}`}
                  onClick={() => setFamily('local_llama')}
                >
                  Offline
                </button>
              </div>

              <div className="saar-rocker" style={{ gridTemplateColumns: '1fr 1fr' }} role="group" aria-label="Mix Mode">
                <button
                  type="button"
                  className={`saar-rocker-btn ${mixMode === 'new' ? 'active' : ''}`}
                  onClick={() => setMixMode('new')}
                >
                  New Mannan
                </button>
                <button
                  type="button"
                  className={`saar-rocker-btn ${mixMode === 'existing' ? 'active' : ''}`}
                  onClick={() => setMixMode('existing')}
                >
                  Merge Existing
                </button>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <label className="saar-btn" style={{ flex: 1 }}>
                  + PDF / Doc
                  <input type="file" accept=".pdf,.txt,.md" className="saar-file-input" onChange={onPdfUpload} />
                </label>
                <button
                  className="saar-btn saar-btn-terracotta"
                  style={{ flex: 1 }}
                  onClick={runNotebookMix}
                  disabled={isMixing}
                >
                  {isMixing ? 'Weaving...' : mixMode === 'existing' ? 'Merge Mannan' : 'Mix Mannan'}
                </button>
              </div>
            </div>

            {mixMode === 'existing' && vault.mannans.length > 0 && (
              <div className="saar-meta-strip" style={{ marginTop: 10 }}>
                <label style={{ width: '100%' }}>
                  TARGET MANNAN:{' '}
                  <select
                    className="saar-inline-select"
                    value={targetMannanId}
                    onChange={(e) => setTargetMannanId(e.target.value)}
                  >
                    {vault.mannans.map((m) => (
                      <option key={m.id} value={m.id}>{m.title}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="saar-mixer-sources">
              <div className="saar-source-col">
                <div className="saar-deck-heading">Shruti Transcripts ({vault.shrutis.length})</div>
                {vault.shrutis.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>None yet.</p>
                ) : (
                  vault.shrutis.map((sh) => {
                    const parentAudio = vault.audios.find((a) => a.id === sh.audioId);
                    return (
                      <label key={sh.id} className="saar-check-row">
                        <span>
                          <input
                            type="checkbox"
                            checked={selectedShrutiIds.includes(sh.id)}
                            onChange={(e) =>
                              setSelectedShrutiIds((prev) =>
                                e.target.checked ? [...prev, sh.id] : prev.filter((x) => x !== sh.id)
                              )
                            }
                          />{' '}
                          <strong>{sh.engineUsed}</strong>
                          {parentAudio ? ` · ${parentAudio.title}` : ''}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="saar-source-col">
                <div className="saar-deck-heading">Smaran Reflections ({vault.smarans.length})</div>
                {vault.smarans.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>None yet.</p>
                ) : (
                  vault.smarans.map((s) => (
                    <label key={s.id} className="saar-check-row">
                      <span>
                        <input
                          type="checkbox"
                          checked={selectedSmaranIds.includes(s.id)}
                          onChange={(e) =>
                            setSelectedSmaranIds((prev) =>
                              e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)
                            )
                          }
                        />{' '}
                        {s.title}
                      </span>
                    </label>
                  ))
                )}
              </div>

              <div className="saar-source-col">
                <div className="saar-deck-heading">PDFs &amp; Documents ({vault.pdfs.length})</div>
                {vault.pdfs.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--ink-muted)', margin: 0 }}>Tap + PDF / Doc above.</p>
                ) : (
                  vault.pdfs.map((p: PdfSourceItem) => (
                    <div key={p.id} className="saar-check-row">
                      <label style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={selectedPdfIds.includes(p.id)}
                          onChange={(e) =>
                            setSelectedPdfIds((prev) =>
                              e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                            )
                          }
                        />{' '}
                        {p.fileName}{' '}
                        <small style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-muted)' }}>
                          ({(p.extractedText?.trim().length || 0).toLocaleString()} chars)
                        </small>
                      </label>
                      <button
                        className="saar-btn saar-btn-sm saar-btn-ghost"
                        onClick={() => handleDeletePdf(p.id)}
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          <section className="saar-paper">
            <h2 className="saar-paper-title" style={{ marginBottom: 14 }}>
              Saved Mannan Syntheses ({vault.mannans.length})
            </h2>
            {vault.mannans.length === 0 ? (
              <p className="saar-prose" style={{ color: 'var(--ink-muted)' }}>
                Select any combination of Shruti transcripts, Smaran notes, and PDFs above, then tap <strong>Mix Mannan</strong>.
              </p>
            ) : (
              vault.mannans.map((m) => {
                const expKey = `exp_mn_${m.id}`;
                const moreKey = `more_mn_${m.id}`;
                return (
                  <div key={m.id} className="saar-run-block">
                    <div className="saar-run-head">
                      <span className="saar-tag">{m.title}</span>
                      <div className="saar-run-actions">
                        <button
                          className="saar-btn saar-btn-sm"
                          onClick={() => handleCopyText('Mannan', m.bodyMarkdown)}
                        >
                          Copy
                        </button>
                        <div className="saar-menu-wrap">
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(openMenuId === expKey ? null : expKey);
                            }}
                          >
                            Export ▾
                          </button>
                          {renderExportMenu(expKey, m.title, m.bodyMarkdown, 'mannan')}
                        </div>
                        <div className="saar-menu-wrap">
                          <button
                            className="saar-btn saar-btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(openMenuId === moreKey ? null : moreKey);
                            }}
                          >
                            ⋯
                          </button>
                          {openMenuId === moreKey && (
                            <div className="saar-menu" onClick={(e) => e.stopPropagation()}>
                              <button className="saar-menu-item" onClick={() => handleRenameMannan(m)}>
                                <span>Rename</span>
                              </button>
                              <button
                                className="saar-menu-item danger"
                                onClick={() => handleDeleteMannan(m.id)}
                              >
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <p className="saar-prose">{m.bodyMarkdown}</p>
                  </div>
                );
              })
            )}
          </section>
        </div>
      )}

      {activeTab === 'settings' && (
        <section className="saar-paper" style={{ maxWidth: 560 }}>
          <h2 className="saar-paper-title" style={{ marginBottom: 16 }}>Keys &amp; Vault Settings</h2>

          <label className="saar-field">
            <span>Sarvam AI API Key (stored only on this device)</span>
            <input
              className="saar-input"
              type="password"
              value={keys.sarvamApiKey}
              onChange={(e) => setKeys({ ...keys, sarvamApiKey: e.target.value })}
              placeholder="Sarvam subscription key..."
            />
          </label>

          <label className="saar-field">
            <span>Google Gemini API Key (stored only on this device)</span>
            <input
              className="saar-input"
              type="password"
              value={keys.googleApiKey}
              onChange={(e) => setKeys({ ...keys, googleApiKey: e.target.value })}
              placeholder="AIza..."
            />
          </label>

          <label className="saar-field">
            <span>Processing Tier</span>
            <select
              className="saar-input"
              value={tier}
              onChange={(e) => setTier(Number(e.target.value) as LadderTier)}
            >
              <option value={2}>Tier 2 — Live BYOK (Sarvam / Gemini)</option>
              <option value={1}>Tier 1 — Offline Mode</option>
            </select>
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            <button className="saar-btn saar-btn-terracotta" onClick={handleSaveKeys}>
              Save Keys
            </button>
            <button className="saar-btn" onClick={syncCloudHook}>
              Cloud Sync Hook
            </button>
            <button className="saar-btn saar-btn-danger" onClick={handleClearVault}>
              Clear Vault
            </button>
          </div>

          <div className="saar-section" style={{ marginTop: 22, paddingTop: 16, borderTop: '1px solid var(--paper-border)' }}>
            <div className="saar-deck-heading">Simulated Kshan Clips</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {mockSource.getClips().map((c) => (
                <button
                  key={c.clipId}
                  className="saar-btn saar-btn-sm"
                  onClick={() => {
                    addSimulatedClip(c.clipId);
                    setActiveTab('vault');
                  }}
                >
                  + {c.clipId}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

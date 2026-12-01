import { Capacitor } from '@capacitor/core';
import { VoiceRecorder } from 'capacitor-voice-recorder';
import { saveAudioFileToDisk } from '../common/localStore';
import { AudioRecordItem, PostureMode } from '../types/saar';

function extFromMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('aac')) return 'aac';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  return 'aac';
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

function formatTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

export async function startInAppRecording(): Promise<void> {
  const can = await VoiceRecorder.canDeviceVoiceRecord();
  if (!can.value) {
    throw new Error('This device or browser does not support voice recording.');
  }

  const hasPerm = await VoiceRecorder.hasAudioRecordingPermission();
  if (!hasPerm.value) {
    const req = await VoiceRecorder.requestAudioRecordingPermission();
    if (!req.value) {
      throw new Error('Microphone permission denied. Please allow mic access in Android Settings.');
    }
  }

  await VoiceRecorder.startRecording();
}

export async function pauseInAppRecording(): Promise<void> {
  await VoiceRecorder.pauseRecording();
}

export async function resumeInAppRecording(): Promise<void> {
  await VoiceRecorder.resumeRecording();
}

export async function cancelInAppRecording(): Promise<void> {
  try {
    await VoiceRecorder.stopRecording();
  } catch {
    // Ignore if already stopped
  }
}

export async function stopAndSaveInAppRecording(posture: PostureMode): Promise<AudioRecordItem> {
  const result = await VoiceRecorder.stopRecording();
  const base64 = result.value?.recordDataBase64;
  const mimeType = result.value?.mimeType || 'audio/aac';

  if (!base64) {
    throw new Error('Recording returned empty audio data.');
  }

  const id = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ext = extFromMime(mimeType);
  const postureCap = posture.charAt(0).toUpperCase() + posture.slice(1);
  const fileName = `${postureCap}_${formatTimestamp()}.${ext}`;
  const approxBytes = Math.floor((base64.length * 3) / 4);

  let storagePath: string | undefined;
  let playbackUrl: string | undefined;

  if (Capacitor.isNativePlatform()) {
    storagePath = await saveAudioFileToDisk(id, fileName, base64);
  } else {
    playbackUrl = base64ToBlobUrl(base64, mimeType);
  }

  return {
    id,
    title: fileName,
    sourceKind: 'upload',
    posture,
    createdAtIso: new Date().toISOString(),
    mimeType,
    sizeBytes: approxBytes,
    storagePath,
    dataUrlOrBlobUrl: playbackUrl
  };
}

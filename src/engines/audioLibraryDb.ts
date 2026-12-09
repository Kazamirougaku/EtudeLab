import type { VocalProcessMode } from '../core/types';

export interface SavedTrackSettings {
  speed: number;
  semitones: number;
  fineCents: number;
  applyTemperamentShift: boolean;
  preAmpDb: number;
  eqGains: number[]; // length 7
  leftWeight: number;
  rightWeight: number;
  monoToBothEars: boolean;
  vocalMode: VocalProcessMode;
  loopA: number;
  loopB: number;
  loopEnabled: boolean;
  scoreKey: number;
}

export interface StoredTrackRecord {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  durationSec: number;
  updatedAt: number;
  fileBlob: Blob;
  settings: SavedTrackSettings;
}

export interface StoredTrackSummary {
  id: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  updatedAt: number;
}

const DB_NAME = 'mpw-audio-library-v1';
const STORE_NAME = 'tracks';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveTrackToLibrary(record: StoredTrackRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save track'));
    });
    db.close();
  } catch {
    // Gracefully degrade if private browsing blocks IndexedDB quota
  }
}

export async function updateTrackSettingsInLibrary(
  id: string,
  settings: SavedTrackSettings,
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredTrackRecord | undefined;
        if (existing) {
          existing.settings = settings;
          existing.updatedAt = Date.now();
          store.put(existing);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to update settings'));
    });
    db.close();
  } catch {
    // Ignore storage errors
  }
}

export async function listLibraryTracks(): Promise<StoredTrackSummary[]> {
  try {
    const db = await openDb();
    const list = await new Promise<StoredTrackSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredTrackRecord[]) ?? [];
        const summaries = rows
          .map((r) => ({
            id: r.id,
            name: r.name,
            sizeBytes: r.sizeBytes,
            durationSec: r.durationSec,
            updatedAt: r.updatedAt,
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(summaries);
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return [];
  }
}

export async function loadTrackFromLibrary(id: string): Promise<StoredTrackRecord | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredTrackRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredTrackRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function deleteTrackFromLibrary(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

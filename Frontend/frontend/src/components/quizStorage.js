import { scanQuizQuestions } from "../api/client";

// What the quiz screens keep in the browser so a refresh (or a phone closing
// the tab) loses nothing: a teacher's unfinished quizzes, photos still being
// scanned, and the answers a student has picked but not submitted.

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

function readJson(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: keep working, it just isn't saved.
  }
}

// ------------------------------------------------------------ teacher drafts

const draftsKey = (username) => `learnmate_quiz_drafts:${username ?? ""}`;
const oldDraftKey = (username) => `learnmate_quiz_draft:${username ?? ""}`; // before several drafts were allowed

export const newDraftId = newId;

function readDrafts(username) {
  const drafts = readJson(draftsKey(username)) ?? {};
  const old = readJson(oldDraftKey(username));
  if (!old) return drafts;
  const merged = { ...drafts, [newId()]: { ...old, updatedAt: Date.now() } };
  writeJson(draftsKey(username), merged);
  writeJson(oldDraftKey(username), null);
  return merged;
}

/** Unfinished quizzes, most recently edited first. */
export function listQuizDrafts(username) {
  return Object.entries(readDrafts(username))
    .map(([id, draft]) => ({ ...draft, id }))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export const loadQuizDraft = (username, id) => readDrafts(username)[id] ?? null;

export function saveQuizDraft(username, id, draft) {
  writeJson(draftsKey(username), { ...readDrafts(username), [id]: { ...draft, updatedAt: Date.now() } });
}

export function clearQuizDraft(username, id) {
  const drafts = readDrafts(username);
  if (!(id in drafts)) return;
  delete drafts[id];
  writeJson(draftsKey(username), Object.keys(drafts).length ? drafts : null);
}

// ------------------------------------------------------------ student answers

const answersKey = (username, quizId) => `learnmate_quiz_answers:${username ?? ""}:${quizId}`;

export const loadQuizAnswers = (username, quizId) => readJson(answersKey(username, quizId)) ?? {};
export const saveQuizAnswers = (username, quizId, answers) => writeJson(answersKey(username, quizId), answers);
export const clearQuizAnswers = (username, quizId) => writeJson(answersKey(username, quizId), null);

// ------------------------------------------------------------ photo scans

// The photo is kept (in IndexedDB, as localStorage is too small) until its
// questions are in the quiz. If the page reloads first, the draft finds the
// photo again and scans it afresh.

function photoStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("learnmate", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("scans", { keyPath: "id" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("scans", mode);
      const request = run(tx.objectStore("scans"));
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

/** Keeps a photo with its draft. Still returns a usable scan if storage is blocked. */
export async function addScanPhoto(draftId, file) {
  const scan = { id: newId(), draftId, file };
  try {
    await photoStore("readwrite", (store) => store.put(scan));
  } catch {
    // Scanning still works; it just can't resume after a refresh.
  }
  return scan;
}

export async function pendingScans(draftId) {
  try {
    const all = await photoStore("readonly", (store) => store.getAll());
    return all.filter((s) => s.draftId === draftId);
  } catch {
    return [];
  }
}

const running = new Map(); // scan id -> promise, so leaving and reopening a draft doesn't scan twice

export function runScan(scan) {
  if (!running.has(scan.id)) running.set(scan.id, scanQuizQuestions(scan.file));
  return running.get(scan.id);
}

export const forgetScanRun = (id) => running.delete(id);

export async function removeScanPhoto(id) {
  running.delete(id);
  try {
    await photoStore("readwrite", (store) => store.delete(id));
  } catch {
    // ignore
  }
}

export async function removeDraftScans(draftId) {
  for (const scan of await pendingScans(draftId)) await removeScanPhoto(scan.id);
}

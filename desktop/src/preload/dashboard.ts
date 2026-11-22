import type { FitnessProfile, FoodItem, MealKind, MealRow } from '../shared/fitness/food';
import { contextBridge, ipcRenderer } from 'electron';
import {
  type AudioDevice,
  Ch,
  type Dictation,
  type Reminder,
  type AddReminderReply,
  type LocalStatus,
  type AccountInfo,
  type ConnectorsInfo,
  type TodayResult,
  type AddResult,
  type NewEvent,
  type RangeResult,
  type SyncView,
  type Folder,
  type KeyInfo,
  MAX_BATCH,
  type Note,
  type Page,
  type PomodoroAction,
  type PomodoroSession,
  type Reel,
  type ReelAccount,
  type ReelAccountView,
  type ReelCategory,
  type ReelFetchResult,
  type ReelPageResult,
  type FitnessDay,
  type FitnessWeekDay,
  type ReelTranscribeResult,
  type ReelUnsaveResult,
  type ReelVideo,
  type FetchAudioResult,
  type CloudUsageResult,
  type CloneResult,
  type MakeResult,
  type Settings,
  type StatusMap,
  type TestResult,
  type MicLevel,
  type MicTestResult,
  type UpdateStatus,
} from '../shared/channels';
import { chunk } from '../shared/format';
import type { VoiceState } from '../shared/asr/protocol';
import type { Pomodoro } from '../shared/pomodoro';
import type { ImageExt } from '../shared/page-images';
import type { ModelId, TranscribeLanguage } from '../shared/transcription';

const subscribe = (channel: string, cb: () => void) => {
  const listener = () => cb();
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.off(channel, listener);
  };
};

/** Like subscribe, for channels that carry a payload. */
const subscribeWith = <T>(channel: string, cb: (payload: T) => void) => {
  const listener = (_e: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.off(channel, listener);
  };
};

type WavRequest = { requestId: number; bytes: Uint8Array; mimeType: string };
type WavReply = { requestId: number; bytes: Uint8Array } | { requestId: number; error: string };

const dashboardApi = {
  listNotes: (): Promise<Note[]> => ipcRenderer.invoke(Ch.NotesList),
  renameNote: (id: string, title: string): Promise<Note> => ipcRenderer.invoke(Ch.NotesRename, { id, title }),
  deleteNote: (id: string): Promise<void> => ipcRenderer.invoke(Ch.NotesDelete, id),
  revealNote: (id: string): Promise<void> => ipcRenderer.invoke(Ch.NotesReveal, id),
  fetchAudio: (id: string): Promise<FetchAudioResult> => ipcRenderer.invoke(Ch.NotesFetchAudio, id),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke(Ch.SettingsGet),
  setSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke(Ch.SettingsSet, patch),
  captureHotkey: (): Promise<{ keycodes: number[]; label: string }> => ipcRenderer.invoke(Ch.HotkeyCapture),
  listDevices: (): Promise<AudioDevice[]> => ipcRenderer.invoke(Ch.DevicesList),
  openRecordingsFolder: (): Promise<void> => ipcRenderer.invoke(Ch.OpenRecordingsFolder),
  // Main caps each call at MAX_BATCH ids; larger selections go in sequential batches.
  moveNotes: async (ids: string[], folderId: string | null): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.NotesMove, { ids: batch, folderId });
  },
  deleteNotes: async (ids: string[]): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.NotesDeleteMany, batch);
  },
  starNotes: async (ids: string[], starred: boolean): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.NotesStar, { ids: batch, starred });
  },
  setShow: (id: string, show: string | null): Promise<Note> => ipcRenderer.invoke(Ch.NotesSetShow, { id, show }),
  listFolders: (): Promise<Folder[]> => ipcRenderer.invoke(Ch.FoldersList),
  createFolder: (name: string, parentId: string | null): Promise<Folder> =>
    ipcRenderer.invoke(Ch.FoldersCreate, { name, parentId }),
  renameFolder: (id: string, name: string): Promise<Folder> => ipcRenderer.invoke(Ch.FoldersRename, { id, name }),
  moveFolder: (id: string, parentId: string | null): Promise<Folder> =>
    ipcRenderer.invoke(Ch.FoldersMove, { id, parentId }),
  deleteFolder: (id: string): Promise<void> => ipcRenderer.invoke(Ch.FoldersDelete, id),
  listPages: (): Promise<Page[]> => ipcRenderer.invoke(Ch.PagesList),
  createPage: (folderId: string | null): Promise<Page> => ipcRenderer.invoke(Ch.PagesCreate, { folderId }),
  renamePage: (id: string, title: string): Promise<Page> => ipcRenderer.invoke(Ch.PagesRename, { id, title }),
  /** `expected`: the text this edit started from; if the page changed since, the other text is kept as a copy. */
  setPageBody: (id: string, body: string, expected?: string): Promise<Page> =>
    ipcRenderer.invoke(Ch.PagesSetBody, { id, body, expected }),
  appendPageEntry: (id: string, text: string): Promise<Page> =>
    ipcRenderer.invoke(Ch.PagesAppendEntry, { id, text }),
  setPageTask: (id: string, line: number, checked: boolean): Promise<Page> =>
    ipcRenderer.invoke(Ch.PagesSetTask, { id, line, checked }),
  /** The page was opened: its "new" dot goes. */
  markPageSeen: (id: string): Promise<void> => ipcRenderer.invoke(Ch.PagesSeen, id),
  movePages: async (ids: string[], folderId: string | null): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.PagesMove, { ids: batch, folderId });
  },
  starPages: async (ids: string[], starred: boolean): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.PagesStar, { ids: batch, starred });
  },
  deletePages: async (ids: string[]): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.PagesDeleteMany, batch);
  },
  savePageImage: (bytes: Uint8Array, ext: ImageExt): Promise<string> =>
    ipcRenderer.invoke(Ch.PagesSaveImage, { bytes, ext }),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke(Ch.OpenExternal, url),
  setTranscript: (id: string, text: string): Promise<Note> => ipcRenderer.invoke(Ch.NotesSetTranscript, { id, text }),
  getTranscriptionStatus: (): Promise<StatusMap> => ipcRenderer.invoke(Ch.TranscriptionGetStatus),
  transcribeNotes: async (ids: string[], language: TranscribeLanguage): Promise<void> => {
    for (const batch of chunk(ids, MAX_BATCH)) await ipcRenderer.invoke(Ch.TranscriptionEnqueue, { ids: batch, language });
  },
  testTranscription: (baseUrl: string, model: string): Promise<TestResult> =>
    ipcRenderer.invoke(Ch.TranscriptionTest, { baseUrl, model }),
  cloudUsage: (): Promise<CloudUsageResult> => ipcRenderer.invoke(Ch.TranscriptionCloudUsage),
  makePolished: (id: string): Promise<MakeResult> => ipcRenderer.invoke(Ch.PolishedMake, id),
  removePolished: (id: string): Promise<void> => ipcRenderer.invoke(Ch.PolishedRemove, id),
  getVoiceState: (): Promise<VoiceState | { signedOut: true }> => ipcRenderer.invoke(Ch.VoiceState),
  voiceSample: (voiceId: string): Promise<string | null> => ipcRenderer.invoke(Ch.VoiceSample, voiceId),
  cloneVoice: (consent: true): Promise<CloneResult> => ipcRenderer.invoke(Ch.VoiceClone, { consent }),
  removeVoice: (): Promise<VoiceState> => ipcRenderer.invoke(Ch.VoiceRemove),
  getKeyInfo: (): Promise<KeyInfo> => ipcRenderer.invoke(Ch.TranscriptionKeyInfo),
  setKey: (key: string): Promise<KeyInfo> => ipcRenderer.invoke(Ch.TranscriptionSetKey, { key }),
  removeKey: (): Promise<KeyInfo> => ipcRenderer.invoke(Ch.TranscriptionRemoveKey),
  sendWav: (reply: WavReply): Promise<void> => ipcRenderer.invoke(Ch.TranscriptionWav, reply),
  onTranscriptionStatus: (cb: (status: StatusMap) => void) => subscribeWith(Ch.TranscriptionStatus, cb),
  onNeedWav: (cb: (req: WavRequest) => void) => subscribeWith(Ch.TranscriptionNeedWav, cb),
  listDictations: (): Promise<Dictation[]> => ipcRenderer.invoke(Ch.DictationsList),
  copyDictation: (id: string): Promise<void> => ipcRenderer.invoke(Ch.DictationsCopy, { id }),
  clearDictations: (): Promise<void> => ipcRenderer.invoke(Ch.DictationsClear),
  onDictationsChanged: (cb: () => void) => subscribe(Ch.DictationsChanged, cb),
  localStatus: (): Promise<LocalStatus> => ipcRenderer.invoke(Ch.LocalStatus),
  installLocal: (modelId: ModelId): Promise<void> => ipcRenderer.invoke(Ch.LocalInstall, { modelId }),
  cancelLocal: (): Promise<void> => ipcRenderer.invoke(Ch.LocalCancel),
  removeLocal: (modelId: ModelId, engineToo?: boolean): Promise<void> =>
    ipcRenderer.invoke(Ch.LocalRemove, { modelId, engineToo }),
  testLocal: (): Promise<TestResult> => ipcRenderer.invoke(Ch.LocalTest),
  onLocalChanged: (cb: (status: LocalStatus) => void) => subscribeWith(Ch.LocalChanged, cb),
  appMode: (): Promise<'signin' | 'profile'> => ipcRenderer.invoke(Ch.AppMode),
  getAccount: (): Promise<AccountInfo> => ipcRenderer.invoke(Ch.AccountGet),
  signIn: (): Promise<void> => ipcRenderer.invoke(Ch.AccountSignIn),
  cancelSignIn: (): Promise<void> => ipcRenderer.invoke(Ch.AccountCancel),
  signOut: (): Promise<void> => ipcRenderer.invoke(Ch.AccountSignOut),
  pendingBeforeSignOut: (): Promise<number> => ipcRenderer.invoke(Ch.AccountPending),
  onAccountChanged: (cb: (info: AccountInfo) => void) => subscribeWith(Ch.AccountChanged, cb),
  getSync: (): Promise<SyncView> => ipcRenderer.invoke(Ch.SyncGet),
  syncNow: (): Promise<void> => ipcRenderer.invoke(Ch.SyncNow),
  onSyncChanged: (cb: (view: SyncView) => void) => subscribeWith(Ch.SyncChanged, cb),
  getConnectors: (): Promise<ConnectorsInfo> => ipcRenderer.invoke(Ch.ConnectorsGet),
  connectGoogle: (): Promise<void> => ipcRenderer.invoke(Ch.ConnectorsConnect),
  cancelConnect: (): Promise<void> => ipcRenderer.invoke(Ch.ConnectorsCancel),
  disconnectGoogle: (): Promise<void> => ipcRenderer.invoke(Ch.ConnectorsDisconnect),
  calendarToday: (): Promise<TodayResult> => ipcRenderer.invoke(Ch.CalendarToday),
  calendarRange: (from: number, to: number): Promise<RangeResult> => ipcRenderer.invoke(Ch.CalendarRange, { from, to }),
  createEvent: (e: NewEvent): Promise<AddResult> => ipcRenderer.invoke(Ch.CalendarCreate, e),
  quickAddEvent: (text: string): Promise<AddResult> => ipcRenderer.invoke(Ch.CalendarQuickAdd, { text }),
  onConnectorsChanged: (cb: (info: ConnectorsInfo) => void) => subscribeWith(Ch.ConnectorsChanged, cb),
  getPomodoro: (): Promise<Pomodoro> => ipcRenderer.invoke(Ch.PomodoroGet),
  pomodoroCommand: (action: PomodoroAction): Promise<void> => ipcRenderer.invoke(Ch.PomodoroCommand, { action }),
  pomodoroSessions: (): Promise<PomodoroSession[]> => ipcRenderer.invoke(Ch.PomodoroSessions),
  clearPomodoroSessions: (): Promise<void> => ipcRenderer.invoke(Ch.PomodoroClearSessions),
  reelsList: (): Promise<Reel[]> => ipcRenderer.invoke(Ch.ReelsList),
  reelsCategories: (): Promise<ReelCategory[]> => ipcRenderer.invoke(Ch.ReelsCategories),
  reelsAddCategory: (name: string, keywords: string[]): Promise<ReelCategory> =>
    ipcRenderer.invoke(Ch.ReelsAddCategory, { name, keywords }),
  reelsUpdateCategory: (id: string, patch: { name?: string; keywords?: string[] }): Promise<void> =>
    ipcRenderer.invoke(Ch.ReelsUpdateCategory, { id, ...patch }),
  reelsDeleteCategory: (id: string): Promise<void> => ipcRenderer.invoke(Ch.ReelsDeleteCategory, id),
  reelsReorder: (ids: string[]): Promise<void> => ipcRenderer.invoke(Ch.ReelsReorder, ids),
  reelsMove: (ids: string[], categoryId: string): Promise<void> => ipcRenderer.invoke(Ch.ReelsMove, { ids, categoryId }),
  reelsRemove: (ids: string[]): Promise<void> => ipcRenderer.invoke(Ch.ReelsRemove, ids),
  reelsUnsave: (ids: string[]): Promise<ReelUnsaveResult> => ipcRenderer.invoke(Ch.ReelsUnsave, ids),
  reelsTranscribe: (ids: string[]): Promise<ReelTranscribeResult> => ipcRenderer.invoke(Ch.ReelsTranscribe, ids),
  reelsMakePage: (id: string): Promise<ReelPageResult> => ipcRenderer.invoke(Ch.ReelsMakePage, id),
  reelsSetWatched: (ids: string[], watched: boolean): Promise<void> => ipcRenderer.invoke(Ch.ReelsSetWatched, { ids, watched }),
  fitnessDay: (day: string): Promise<FitnessDay> => ipcRenderer.invoke(Ch.FitnessDay, day),
  fitnessWeek: (day: string): Promise<FitnessWeekDay[]> => ipcRenderer.invoke(Ch.FitnessWeek, day),
  fitnessLogMeal: (text: string): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessLogMeal, text),
  fitnessRetryMeal: (id: string): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessRetryMeal, id),
  fitnessLogDay: (text: string): Promise<MealRow[]> => ipcRenderer.invoke(Ch.FitnessLogDay, text),
  fitnessAddManual: (item: FoodItem): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessAddManual, item),
  fitnessItemAmount: (mealId: string, index: number, amount: number): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessItemAmount, { mealId, index, amount }),
  fitnessRemoveItem: (mealId: string, index: number): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessRemoveItem, { mealId, index }),
  fitnessMealKind: (mealId: string, kind: MealKind): Promise<MealRow> => ipcRenderer.invoke(Ch.FitnessMealKind, { mealId, kind }),
  fitnessDeleteMeal: (id: string): Promise<void> => ipcRenderer.invoke(Ch.FitnessDeleteMeal, id),
  fitnessAddWater: (ml?: number): Promise<void> => ipcRenderer.invoke(Ch.FitnessAddWater, ml),
  fitnessDeleteWater: (id: string): Promise<void> => ipcRenderer.invoke(Ch.FitnessDeleteWater, id),
  fitnessAddWeight: (kg: number): Promise<void> => ipcRenderer.invoke(Ch.FitnessAddWeight, kg),
  fitnessDeleteWeight: (id: string): Promise<void> => ipcRenderer.invoke(Ch.FitnessDeleteWeight, id),
  fitnessSetProfile: (p: Omit<FitnessProfile, 'updatedAt'>): Promise<FitnessProfile> => ipcRenderer.invoke(Ch.FitnessSetProfile, p),
  onFitnessChanged: (cb: () => void) => subscribe(Ch.FitnessChanged, cb),
  onOpenFitness: (cb: () => void) => subscribe(Ch.OpenFitness, cb),
  reelsSortOther: (): Promise<number> => ipcRenderer.invoke(Ch.ReelsSortOther),
  reelsAutoSortAllowed: (): Promise<boolean> => ipcRenderer.invoke(Ch.ReelsAutoSortAllowed),
  reelsVideo: (shortcode: string): Promise<ReelVideo> => ipcRenderer.invoke(Ch.ReelsVideo, shortcode),
  reelsFeedOpen: (open: boolean): Promise<void> => ipcRenderer.invoke(Ch.ReelsFeedOpen, open),
  reelsAccounts: (): Promise<ReelAccountView[]> => ipcRenderer.invoke(Ch.ReelsAccounts),
  reelsAddAccount: (): Promise<ReelAccount | null> => ipcRenderer.invoke(Ch.ReelsAddAccount),
  reelsSignOut: (id: string): Promise<void> => ipcRenderer.invoke(Ch.ReelsSignOut, id),
  reelsFetch: (id: string): Promise<ReelFetchResult> => ipcRenderer.invoke(Ch.ReelsFetch, id),
  onReelsFetchProgress: (cb: (p: { accountId: string; found: number }) => void) => subscribeWith(Ch.ReelsFetchProgress, cb),
  onReelsChanged: (cb: () => void) => subscribe(Ch.ReelsChanged, cb),
  onReelThumb: (cb: (e: { id: string; thumb: Reel['thumb']; media: Reel['media'] }) => void) => subscribeWith(Ch.ReelThumb, cb),
  onPomodoroChanged: (cb: (timer: Pomodoro) => void) => subscribeWith(Ch.PomodoroChanged, cb),
  listReminders: (): Promise<Reminder[]> => ipcRenderer.invoke(Ch.RemindersList),
  addReminder: (text: string): Promise<AddReminderReply> => ipcRenderer.invoke(Ch.RemindersAdd, { text }),
  updateReminder: (id: string, patch: { text?: string; dueAt?: number }): Promise<void> => ipcRenderer.invoke(Ch.RemindersUpdate, { id, ...patch }),
  snoozeReminder: (id: string): Promise<void> => ipcRenderer.invoke(Ch.RemindersSnooze, { id }),
  doneReminder: (id: string): Promise<void> => ipcRenderer.invoke(Ch.RemindersDone, { id }),
  cancelReminder: (id: string): Promise<void> => ipcRenderer.invoke(Ch.RemindersCancel, { id }),
  onRemindersChanged: (cb: () => void) => subscribe(Ch.RemindersChanged, cb),
  onOpenReminders: (cb: () => void) => subscribe(Ch.OpenReminders, cb),
  onOpenReelsUnwatched: (cb: () => void) => subscribe(Ch.OpenReelsUnwatched, cb),
  getOnboarding: (): Promise<boolean> => ipcRenderer.invoke(Ch.OnboardingGet),
  onOnboardingChanged: (cb: (show: boolean) => void) => subscribeWith(Ch.OnboardingChanged, cb),
  finishOnboarding: (): Promise<void> => ipcRenderer.invoke(Ch.OnboardingFinish),
  testMic: (deviceId: string | null): Promise<MicTestResult> => ipcRenderer.invoke(Ch.MicTest, { deviceId }),
  getNote: (id: string): Promise<Note | null> => ipcRenderer.invoke(Ch.NotesGet, id),
  saveAudioBlock: (a: { pageId: string; bytes: Uint8Array; durationMs: number; mimeType: string }): Promise<string> =>
    ipcRenderer.invoke(Ch.PagesSaveAudio, a),
  onMicLevel: (cb: (l: MicLevel) => void) => subscribeWith(Ch.MicLevel, cb),
  onPomodoroSessionsChanged: (cb: () => void) => subscribe(Ch.PomodoroSessionsChanged, cb),
  onPagesChanged: (cb: () => void) => subscribe(Ch.PagesChanged, cb),
  onNotesChanged: (cb: () => void) => subscribe(Ch.NotesChanged, cb),
  onFoldersChanged: (cb: () => void) => subscribe(Ch.FoldersChanged, cb),
  onSettingsChanged: (cb: () => void) => subscribe(Ch.SettingsChanged, cb),
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke(Ch.UpdatesGet),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke(Ch.UpdatesCheck),
  restartToUpdate: (): Promise<'restarting' | 'busy' | 'not-ready'> => ipcRenderer.invoke(Ch.UpdatesRestart),
  onUpdatesChanged: (cb: (status: UpdateStatus) => void) => subscribeWith(Ch.UpdatesChanged, cb),
};

export type DashboardApi = typeof dashboardApi;

contextBridge.exposeInMainWorld('dashboardApi', dashboardApi);

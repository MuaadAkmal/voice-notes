// Types and channel names only: safe to import from sandboxed preloads (no zod).
import type { FitnessProfile, MealRow, WaterRow } from './fitness/food.ts';
import type { VoiceState } from './asr/protocol.ts';
import type { ModelId, TranscribeLanguage, TranscriptionSettings } from './transcription.ts';
export type Note = {
  id: string;
  title: string;
  filePath: string; // relative to userData, e.g. recordings/<id>.webm
  durationMs: number;
  sizeBytes: number;
  mimeType: string;
  status: 'ok' | 'missing' | 'remote'; // remote: in the account, not downloaded to this PC yet
  createdAt: number;
  updatedAt: number;
  syncedAt: number | null;
  folderId: string | null; // null = Inbox
  source: RecordingSource; // what was captured
  kind: NoteKind;
  windowTitle: string | null; // foreground window when recording started
  show: string | null; // cleaned-up label from windowTitle, editable
  starred: boolean;
  transcript: string | null; // '' = transcribed, no speech
  transcriptLang: string | null;
  transcribedAt: number | null;
  polishedAt: number | null; // when polished audio (<id>.polished.mp3 in the account) was made; null: none
  pageId?: string | null; // a voice block: the page that owns it (hidden from the note lists)
};

/** 'rewind': the last N seconds of system audio, saved from the film-mode buffer. */
export type NoteKind = 'note' | 'rewind';

/** Where a note was recorded from: the foreground window, and the show label derived from it. */
export type NoteContext = { windowTitle: string; show: string | null };

export const REWIND_SECONDS = [10, 15, 30, 60] as const;
export type RewindSeconds = (typeof REWIND_SECONDS)[number];

export type Folder = {
  id: string;
  name: string;
  parentId: string | null; // null = top level
  createdAt: number;
  updatedAt: number;
};

/** A markdown text note. The body is stored exactly as typed. */
export type Page = {
  id: string;
  title: string;
  body: string;
  folderId: string | null; // null = Inbox
  starred: boolean;
  createdAt: number;
  updatedAt: number;
};

/** A card on the Home page. quick-add appends entries to pageId; page shows pageId's body. */
/** w/h: grid columns/rows spanned (1–4); absent = the type's default size. */
export type HomeWidget = (
  | { id: string; type: 'quick-add'; pageId: string; label: string }
  | { id: string; type: 'page'; pageId: string }
  | { id: string; type: 'calendar'; pageId?: never } // Today's calendar: no page, at most one
  | { id: string; type: 'reminders'; pageId?: never } // Upcoming reminders (this PC's): no page, at most one
  | { id: string; type: 'reels'; pageId?: never } // Reels this week (this PC's): no page, at most one
  | { id: string; type: 'fitness'; pageId?: never } // Fitness today (synced records): no page, at most one
) & { w?: number; h?: number; locked?: true }; // locked: the built-in Review later card, never removed

export type Settings = {
  hotkey: number[]; // uiohook keycodes
  hotkeyLabel: string;
  micDeviceId: string | null;
  launchAtLogin: boolean;
  showIdlePill: boolean;
  hotkeyPaused: boolean;
  theme: Theme;
  recordingSource: RecordingSource;
  pillPosition: PillPosition | null; // null = bottom-centre (of the monitor in use, or the primary display)
  pillFollowsFocus: boolean; // the pill moves to the monitor of the window in front
  filmMode: boolean; // keep a rolling system-audio buffer for rewind; forced off at every launch
  rewindSeconds: RewindSeconds;
  autoPause: boolean; // pause playing media while recording a mic note
  homeWidgets: HomeWidget[]; // Home page cards, in order (at most 24)
  transcription: TranscriptionSettings;
  transcribeLanguage: TranscribeLanguage; // last used in the Transcribe menu
  laterPageId: string | null; // the built-in Review later page; created at boot
  laterSites: LaterSite[]; // what's saved for later from these goes on their own page; the rest to Review later
  notesPageId: string | null; // the built-in Quick notes page, where "Note, …" lands when no page matches; created at boot
  dictationHotkey: number[]; // uiohook keycodes: hold to dictate into the focused app
  dictationHotkeyLabel: string;
  dictationSound: boolean;
  dictationCleanup: boolean | null; // tidy dictated text before pasting it (Groq, through the commands function); null = on with Cloud only // a ping when dictation starts listening
  voiceToCalendar: boolean; // "Calendar, …" dictations become Google Calendar events while connected
  voiceReminders: boolean; // "Remind me to … in 10 min" dictations become reminders on this PC (+ Google Calendar while connected)
  voiceToLists: boolean; // "List, …" dictations add to a page (via the `commands` function) while signed in
  voiceToFolders: boolean; // a voice note starting "Pixie, <folder>" is filed there (its first seconds are transcribed)
  noteWakeWords: string[]; // no longer read: the wake word is always "Pixie" (DEFAULT_WAKE_WORDS); kept so older pc.json files and apps still validate
  pomodoro: PomodoroSettings;
  autoTranscribe: boolean; // new notes recorded on this PC are transcribed without asking
  autoTitle: boolean; // a transcribed note still on its default title gets one written by AI (the `commands` function)
  voiceNoteCleanup: boolean; // a Cloud voice note's transcript is cleaned up (no fillers, tidied) before it is saved
  customWords: string[]; // names and jargon every transcription is steered towards (synced)
  cloudWarnedPeriod: string | null; // the Cloud month (its resetsAt) the 80% notice was shown for
  cloudOutPeriod: string | null; // the Cloud month the minutes-used notice was shown for
  languageLearner: boolean; // a "Pixie, I learned … in Tamil" word is written with pronunciation and meaning
  onboarded: boolean; // the account has seen (or skipped) the first-run screen, or had data before it existed (synced)
  onboardingPending: boolean; // this PC started the first-run screen and it isn't finished yet (survives a restart)
  ttsVoice: string; // the voice polished audio is read with: a stock ElevenLabs voice id, or 'clone' for the user's own (synced)
  newLines: Record<string, number>; // page id → lines voice commands added since it was last opened (the "new" dot; this PC only)
  storageWarned: 'low' | 'full' | null; // the cloud storage notice last shown; cleared when usage drops under 80%
  reelsAutoSort: boolean; // imported reels go into a matching category (Standard and Pro only)
  reelsDigest: boolean; // the Monday reels notification (and its check for new saves)
  reelsDigestWeek: string | null; // the week (its Monday, YYYY-MM-DD) the digest was last shown for
  fitnessTab: boolean; // the Fitness tab is shown (Connectors page; off by default); its water reminders run only while on
  fitnessWater: { on: boolean; everyMin: number; from: string; to: string }; // water reminders on this PC (HH:MM hours)
  lastPlan: string | null; // the plan /usage last reported, so paid features work offline; null = never seen
};

/** Overlay window top-left, relative to that display's work area. */
export type PillPosition = { displayId: number; x: number; y: number };

export type Theme = 'system' | 'light' | 'dark';
export type RecordingSource = 'mic' | 'system' | 'both';

export type RecordingMode = 'hold' | 'handsfree';

export type OverlayState =
  | { kind: 'idle'; visible: boolean; film?: true } // film: film mode is listening (rewind ready)
  | { kind: 'busy'; message: string }
  | { kind: 'recording'; mode: RecordingMode; startedAt: number; source: RecordingSource; dictation?: true }
  // micOnly: 'both' was requested but system audio failed; titled: confirmation after a title was added
  | { kind: 'saved'; noteId: string; micOnly?: true; titled?: true }
  | { kind: 'error'; message: string; retry: boolean }
  // a short success, e.g. a dictation added to the calendar; undo: Undo / Move to… for what a voice-to-lists command wrote
  // pick: open with the Move to… picker showing ("Move last to…" from the typing input)
  | { kind: 'done'; message: string; undo?: { id: string; pages: { id: string; title: string }[] }; pick?: true }
  | { kind: 'notice'; message: string; action: 'upgrade' }; // Cloud minutes running low or used up, with an Upgrade button

/** The onboarding mic check, every 100 ms: level 0..1; heard = above the silence threshold. */
export type MicLevel = { level: number; heard: boolean; done?: true; error?: true };
export type MicTestResult = { ok: true } | { ok: false; reason: 'busy' };

/** What a drag-and-drop onto the pill carried (empty string = that type was absent). */
export type DropPayload = { text: string; uriList: string; html: string };
/** The pill's Save this: label of the window saved to Review later, or nothing worth saving in front. */
export type CaptureResult = { kind: 'saved'; label: string; page: string } | { kind: 'nothing' };
/** A website with its own page for things saved for later. hosts match subdomains too. */
export type LaterSite = { page: string; hosts: string[]; enabled: boolean };
/** page = the title of the page it went on. */
export type DropResult = { kind: 'saved'; page: string } | { kind: 'ignored' };
/** A dropped item for the Review later page. title null = no usable link text. */
export type LaterItem = { kind: 'link'; url: string; title: string | null } | { kind: 'text'; text: string };

/** A dictation's text, kept for 24 h. app: show label of the window it was dictated into. */
/** Lengths in minutes; a long break replaces every `longBreakEvery`th break. Per PC, never synced. */
export type PomodoroSettings = {
  focusMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  longBreakEvery: number;
  autoStartBreaks: boolean; // off: a finished focus waits for Start on the break
  autoStartFocus: boolean;
  sound: boolean; // the chime when a phase ends
  dailyGoal: number; // sessions a day, for the Pomodoro page
};
/** A finished focus phase (skipped ones don't count). */
export type PomodoroSession = { completedAt: number; focusMs: number };

/** The Fitness tab's view of one day (synced records; targets need a profile and a weight). */
export type FitnessDay = {
  day: string;
  meals: MealRow[];
  water: WaterRow[];
  waterMl: number;
  totals: { kcal: number; protein: number; carbs: number; fat: number };
  targets: { kcal: number; protein: number; waterMl: number } | null;
  weightKg: number | null;
  profile: FitnessProfile | null;
  /** Standard or Pro: typed meals are estimated (else entered by hand). */
  canEstimate: boolean;
};
export type FitnessWeekDay = { day: string; kcal: number; protein: number; weightKg: number | null };

/** Reels tab (this PC only): a category the user sorts saved Instagram reels into. Other is `builtin`. */
export type ReelCategory = { id: string; name: string; keywords: string[]; position: number; builtin: boolean; count: number };
export type Reel = {
  id: string;
  shortcode: string;
  url: string;
  creator: string; // username, '' when Instagram gave none
  creatorName: string;
  caption: string;
  hashtags: string[];
  collections: string[]; // the Instagram collections it's in
  savedAt: number;
  categoryId: string;
  sortedBy: 'auto' | 'manual';
  thumb: 'pending' | 'ready' | 'failed' | 'gone';
  media: 'video' | 'image' | 'unknown';
  accounts: string[]; // ids of the signed-in Instagram accounts that saved it; [] once they all signed out
  transcript: string | null; // what's said in it, on demand: null = not transcribed, '' = no speech
  watchedAt: number | null; // first time it stayed on screen in the player a few seconds; null = not watched yet
};
/** An Instagram account signed in to the Reels tab; `fetchedAt` is when its saved reels were last fetched in full. */
export type ReelAccount = { id: string; username: string; fetchedAt: number | null };
/** With its session: the partition the Instagram view uses, and whether Instagram still has it signed in. */
export type ReelAccountView = ReelAccount & { partition: string; signedIn: boolean };
/** How a fetch of saved reels ended (spec: Errors); `found` counts what it read before stopping. */
export type ReelFetchKind = 'done' | 'signed-out' | 'checkpoint' | 'rate-limited' | 'offline' | 'error';
export type ReelFetchResult = {
  kind: ReelFetchKind;
  found: number;
  summary: ImportSummary;
  username: string;
  /** The account's Instagram collections: categories made from them, and reels moved into them. */
  fromCollections: { created: string[]; moved: number };
};
/** Unsaving reels on Instagram: how many went (and left the app), how many are still saved, and accounts to sign in to again. */
export type ReelUnsaveResult = { unsaved: number; stillSaved: number; signInAgain: string[] };
/** Transcribing reels: how many got a transcript, how many didn't, and the first failure's reason. */
export type ReelTranscribeResult = { done: number; failed: number; error: string | null };
/** A page made from a reel; `error` says why it has no transcript (it was made anyway). */
export type ReelPageResult = { pageId: string; error: string | null };
/** What adding a batch of saved reels did. */
export type ImportSummary = { added: number; sorted: number; toOther: number; alreadyHere: number };
/** A reel's video file, read from its public embed page: `none` when Instagram only offers it on Instagram (licensed music). */
export type ReelVideo =
  | { kind: 'ok'; url: string }
  | { kind: 'none' }
  | { kind: 'gone' }
  | { kind: 'offline' }
  | { kind: 'error' };
export type PomodoroAction = 'start' | 'pause' | 'resume' | 'skip' | 'stop';

export type ReminderStatus = 'pending' | 'done' | 'cancelled';
export type Reminder = {
  id: string;
  text: string;
  dueAt: number;
  createdAt: number;
  status: ReminderStatus;
  /** When the notification was shown for this dueAt (null: not yet). */
  firedAt: number | null;
  googleEventId: string | null;
};

/** A typed reminder: ok with the message the toast shows; a text that isn't a reminder is refused. */
export type AddReminderReply = { ok: boolean; message: string };

export type Dictation = { id: string; text: string; app: string | null; createdAt: number };
/** A dictation clip from the overlay, already 16 kHz mono WAV. */
export type DictationAudio = { bytes: Uint8Array; durationMs: number };

export type AudioDevice = { deviceId: string; label: string };

export type AudioPayload = { bytes: Uint8Array; durationMs: number; mimeType: string; source: RecordingSource; silent?: boolean };

/** Most note ids one bulk IPC call carries (the dashboard preload batches larger selections). */
export const MAX_BATCH = 500;

export const Ch = {
  // main → overlay
  RecorderStart: 'recorder:start', // { deviceId: string | null; source: RecordingSource; ping?: boolean; dictation?: { ping: boolean } }
  RecorderStop: 'recorder:stop',
  RecorderCancel: 'recorder:cancel',
  OverlayTypeShown: 'overlay:type-shown', // { undo: boolean; move: boolean }: the typing input may open, and which buttons work
  OverlayState: 'overlay:state', // OverlayState
  // overlay → main
  RecorderAudio: 'recorder:audio', // AudioPayload
  RecorderError: 'recorder:error', // { message: string }
  OverlayPointer: 'overlay:pointer', // { over: boolean }
  OverlayClick: 'overlay:click',
  OverlayRetry: 'overlay:retry',
  OverlayUpgrade: 'overlay:upgrade', // the notice's Upgrade button: opens the plan page
  OverlayWav: 'overlay:wav', // the pill's answer to transcription:need-wav when there is no dashboard
  OverlayUndo: 'overlay:undo', // { id }: take back what a voice-to-lists command wrote
  OverlayMove: 'overlay:move', // { id, pageId }: put it on that page instead
  OverlayMoveOpen: 'overlay:move-open', // the Move to… picker opened: the pill takes keyboard focus
  OverlayMoveCancel: 'overlay:move-cancel',
  OverlayTypeOpen: 'overlay:type-open', // the idle pill was clicked: open the typing input (main takes keyboard focus)
  OverlayTypeSubmit: 'overlay:type-submit', // { text }: run it like a spoken command, else Quick notes
  OverlayTypeCancel: 'overlay:type-cancel',
  OverlayTypeUndoLast: 'overlay:type-undo-last', // take back the newest list write still held
  OverlayTypeMoveLast: 'overlay:type-move-last', // show that write's Move to… picker
  OverlayDrag: 'overlay:drag', // { dx: number; dy: number } screen px since the last move
  OverlayDragEnd: 'overlay:drag-end',
  OverlayTitleStart: 'overlay:title-start',
  OverlayTitle: 'overlay:title', // { noteId, title }
  OverlayTitleCancel: 'overlay:title-cancel',
  OverlayDiscard: 'overlay:discard', // the hands-free × (same as Esc)
  OverlayDevices: 'overlay:devices', // AudioDevice[] (ids are scoped to the overlay's origin)
  // film mode / auto-pause (main → overlay, then overlay → main)
  FilmMode: 'film:mode', // { on: boolean }
  FilmSave: 'film:save', // { seconds } → answered with film:audio or film:save-error
  FilmAudio: 'film:audio', // AudioPayload of a rewind (own channel: never mistaken for a recording's audio)
  FilmSaveError: 'film:save-error', // { message }
  FilmError: 'film:error', // { message } the buffer's loopback stream failed or ended
  MediaProbe: 'media:probe', // { id } is sound playing?
  MediaProbeResult: 'media:probe-result', // { id, playing }
  LaterDrop: 'later:drop', // DropPayload → DropResult (invoke)
  LaterCapture: 'later:capture', // the pill's Save this: the window in front → CaptureResult (invoke)
  DictationAudio: 'dictation:audio', // DictationAudio
  PomodoroState: 'pomodoro:state', // Pomodoro: the overlay's timer, whenever it changes
  PomodoroDone: 'pomodoro:done', // { focusMs } a focus phase ran to the end
  PomodoroConfig: 'pomodoro:config', // main → overlay: PomodoroSettings
  PomodoroCommand: 'pomodoro:command', // dashboard → main (invoke) → overlay: { action }
  // dashboard ↔ main (invoke)
  NotesList: 'notes:list',
  NotesGet: 'notes:get', // id → Note | null (a voice block in a page too)
  PagesSaveAudio: 'pages:save-audio', // { pageId, bytes, durationMs, mimeType } → note id: a voice block
  NotesRename: 'notes:rename',
  NotesDelete: 'notes:delete',
  NotesReveal: 'notes:reveal',
  NotesFetchAudio: 'notes:fetch-audio', // id → FetchAudioResult (a remote note's audio from the account)
  SettingsGet: 'settings:get',
  SettingsSet: 'settings:set',
  HotkeyCapture: 'hotkey:capture',
  OpenRecordingsFolder: 'app:open-recordings-folder',
  DevicesList: 'devices:list',
  FoldersList: 'folders:list',
  FoldersCreate: 'folders:create',
  FoldersRename: 'folders:rename',
  FoldersMove: 'folders:move',
  FoldersDelete: 'folders:delete',
  NotesMove: 'notes:move',
  NotesDeleteMany: 'notes:delete-many',
  NotesStar: 'notes:star', // { ids, starred }
  NotesSetShow: 'notes:set-show', // { id, show: string | null }
  PagesList: 'pages:list',
  PagesCreate: 'pages:create', // { folderId }
  PagesRename: 'pages:rename', // { id, title }
  PagesSetBody: 'pages:set-body', // { id, body }
  PagesMove: 'pages:move', // { ids, folderId }
  PagesStar: 'pages:star', // { ids, starred }
  PagesAppendEntry: 'pages:append-entry', // { id, text }
  PagesSetTask: 'pages:set-task', // { id, line, checked }
  PagesSeen: 'pages:seen', // page id: it was opened, so its "new" dot goes
  PagesDeleteMany: 'pages:delete-many', // string[]
  PagesSaveImage: 'pages:save-image', // { bytes, ext } → vn-image:// url
  OpenExternal: 'app:open-external', // http(s)/mailto url
  NotesSetTranscript: 'notes:set-transcript', // { id, text } → Note
  TranscriptionGetStatus: 'transcription:get-status', // → StatusMap
  TranscriptionEnqueue: 'transcription:enqueue', // { ids, language }
  TranscriptionTest: 'transcription:test', // { baseUrl, model } → TestResult
  TranscriptionCloudUsage: 'transcription:cloud-usage', // → CloudUsageResult
  TranscriptionKeyInfo: 'transcription:key-info', // → KeyInfo
  TranscriptionSetKey: 'transcription:set-key', // { key } → KeyInfo
  TranscriptionRemoveKey: 'transcription:remove-key', // → KeyInfo
  TranscriptionWav: 'transcription:wav', // { requestId, bytes } | { requestId, error }
  PolishedMake: 'polished:make', // id → MakeResult
  PolishedRemove: 'polished:remove', // id
  VoiceState: 'voice:state', // → VoiceState | { signedOut: true }
  VoiceSample: 'voice:sample', // voiceId → data: URL | null
  VoiceClone: 'voice:clone', // { consent: true } → → VoiceState | { error }
  VoiceRemove: 'voice:remove', // → VoiceState
  DictationsList: 'dictations:list', // → Dictation[]
  DictationsCopy: 'dictations:copy', // { id } main writes the clipboard
  DictationsClear: 'dictations:clear',
  LocalStatus: 'local:status',
  LocalInstall: 'local:install',
  LocalCancel: 'local:cancel',
  LocalRemove: 'local:remove',
  LocalTest: 'local:test',
  AppMode: 'app:mode', // 'signin' | 'profile': which screen the dashboard window shows
  AccountGet: 'account:get',
  AccountSignIn: 'account:sign-in',
  AccountCancel: 'account:cancel',
  AccountSignOut: 'account:sign-out',
  AccountPending: 'account:pending', // number: changes still waiting to upload after a last sync (≤ 10 s)
  SyncGet: 'sync:get',
  SyncNow: 'sync:now',
  ConnectorsGet: 'connectors:get',
  ConnectorsConnect: 'connectors:connect',
  ConnectorsCancel: 'connectors:cancel',
  ConnectorsDisconnect: 'connectors:disconnect',
  CalendarToday: 'calendar:today',
  CalendarRange: 'calendar:range',
  CalendarCreate: 'calendar:create',
  CalendarQuickAdd: 'calendar:quick-add',
  RemindersList: 'reminders:list', // → Reminder[]
  RemindersAdd: 'reminders:add', // { text } → AddReminderReply
  RemindersUpdate: 'reminders:update', // { id, text?, dueAt? }
  RemindersSnooze: 'reminders:snooze', // { id }
  RemindersDone: 'reminders:done', // { id }
  RemindersCancel: 'reminders:cancel', // { id }
  PomodoroGet: 'pomodoro:get', // → Pomodoro
  PomodoroSessions: 'pomodoro:sessions', // → PomodoroSession[]
  PomodoroClearSessions: 'pomodoro:clear-sessions',
  ReelsList: 'reels:list', // → Reel[]
  ReelsCategories: 'reels:categories', // → ReelCategory[]
  ReelsAddCategory: 'reels:add-category', // { name, keywords } → ReelCategory
  ReelsUpdateCategory: 'reels:update-category', // { id, name?, keywords? }
  ReelsDeleteCategory: 'reels:delete-category', // id
  ReelsReorder: 'reels:reorder', // ids
  ReelsMove: 'reels:move', // { ids, categoryId }
  ReelsRemove: 'reels:remove', // ids
  ReelsUnsave: 'reels:unsave', // ids → ReelUnsaveResult
  ReelsTranscribe: 'reels:transcribe', // ids → ReelTranscribeResult (one reel at a time; on demand only)
  ReelsMakePage: 'reels:make-page', // id → ReelPageResult (transcribes first when it can)
  ReelsSetWatched: 'reels:set-watched', // { ids, watched }
  FitnessDay: 'fitness:day', // 'YYYY-MM-DD' → FitnessDay
  FitnessWeek: 'fitness:week', // the last day → FitnessWeekDay[] (7)
  FitnessLogMeal: 'fitness:log-meal', // text → MealRow (kept, then estimated; Standard and Pro)
  FitnessRetryMeal: 'fitness:retry-meal', // id → MealRow
  FitnessLogDay: 'fitness:log-day', // a day as labelled lines → MealRow[] (one per meal; Standard and Pro)
  FitnessAddManual: 'fitness:add-manual', // FoodItem → MealRow (any plan)
  FitnessItemAmount: 'fitness:item-amount', // { mealId, index, amount } → MealRow
  FitnessRemoveItem: 'fitness:remove-item', // { mealId, index } → MealRow
  FitnessMealKind: 'fitness:meal-kind', // { mealId, kind } → MealRow
  FitnessDeleteMeal: 'fitness:delete-meal', // id
  FitnessAddWater: 'fitness:add-water', // ml? (default: the profile's glass)
  FitnessDeleteWater: 'fitness:delete-water', // id
  FitnessAddWeight: 'fitness:add-weight', // kg
  FitnessDeleteWeight: 'fitness:delete-weight', // id
  FitnessSetProfile: 'fitness:set-profile', // profile (without updatedAt) → FitnessProfile
  ReelsSortOther: 'reels:sort-other', // → number moved (Standard and Pro only)
  ReelsAutoSortAllowed: 'reels:auto-sort-allowed', // → boolean
  ReelsVideo: 'reels:video', // shortcode → ReelVideo
  ReelsFeedOpen: 'reels:feed-open', // boolean: the feed is up, so the dashboard keeps running behind other windows
  ReelsAccounts: 'reels:accounts', // → ReelAccountView[]
  ReelsAddAccount: 'reels:add-account', // → ReelAccount, or null when the sign-in window was closed
  ReelsSignOut: 'reels:sign-out', // account id
  ReelsFetch: 'reels:fetch', // account id → ReelFetchResult
  UpdatesGet: 'updates:get', // → UpdateStatus
  UpdatesCheck: 'updates:check',
  UpdatesRestart: 'updates:restart', // → 'restarting' | 'busy' | 'not-ready'
  // main → dashboard
  UpdatesChanged: 'updates:changed', // UpdateStatus
  PagesChanged: 'pages:changed',
  NotesChanged: 'notes:changed',
  SettingsChanged: 'settings:changed',
  FoldersChanged: 'folders:changed',
  DictationsChanged: 'dictations:changed',
  LocalChanged: 'local:changed', // LocalStatus (also download progress)
  AccountChanged: 'account:changed', // AccountInfo
  SyncChanged: 'sync:changed', // SyncView
  ConnectorsChanged: 'connectors:changed', // ConnectorsInfo
  PomodoroChanged: 'pomodoro:changed', // Pomodoro
  RemindersChanged: 'reminders:changed',
  OpenReminders: 'reminders:open', // a notification was clicked: show the Reminders tab
  OpenReelsUnwatched: 'reels:open-unwatched', // the digest was clicked: show Reels, Not watched on
  FitnessChanged: 'fitness:changed', // meals, water, weights or the profile changed (here or pulled)
  OpenFitness: 'fitness:open', // a water reminder was clicked: show the Fitness tab
  OnboardingGet: 'onboarding:get', // → boolean: show the first-run screen
  OnboardingChanged: 'onboarding:changed', // → boolean
  OnboardingFinish: 'onboarding:finish', // finished or skipped: the account is onboarded
  MicTest: 'mic:test', // dashboard → main { deviceId }: the pill listens 3 s → MicTestResult
  MicTestStart: 'mic:test-start', // main → pill { deviceId }
  MicLevel: 'mic:level', // pill → main → dashboard: MicLevel
  PomodoroSessionsChanged: 'pomodoro:sessions-changed',
  ReelsChanged: 'reels:changed',
  ReelsFetchProgress: 'reels:fetch-progress', // { accountId, found } while a fetch runs
  ReelThumb: 'reels:thumb', // { id, thumb, media }: a thumbnail landed (or the reel turned out gone)
  TranscriptionStatus: 'transcription:status', // StatusMap
  TranscriptionNeedWav: 'transcription:need-wav', // { requestId, bytes, mimeType } → answered on transcription:wav
} as const;

/** The app's own updates. `newVersion` can be null: Windows doesn't always name the release. */
export type UpdateStatus = {
  version: string;
  state: 'unsupported' | 'idle' | 'checking' | 'downloading' | 'up-to-date' | 'ready' | 'error';
  newVersion?: string | null;
  error?: string;
};

/** Cloud minutes used this month, in seconds; or why they are unknown. */
export type CloudUsageResult =
  | { used: number; limit: number; resetsAt: string; plan: string }
  | { error: 'signed-out' | 'offline' };

/** A voice note's transcription job; a note with no entry has none (or it finished). */
export type JobStatus = { state: 'queued' } | { state: 'running' } | { state: 'failed'; error: string };
export type StatusMap = Record<string, JobStatus>;
/** What the dashboard may know about the saved API key. */
export type KeyInfo = { saved: boolean; last4: string };
/** What the Account page shows about sync: the state, and whether to ask "Sync this PC with your account?". */
/** Bringing a remote note's audio to this PC: why it didn't work, for the toast. */
export type FetchAudioResult = { ok: true } | { ok: false; reason: 'not-uploaded' | 'offline' | 'sync-off' | 'error' };

/**
 * filesWaiting: audio and images not uploaded yet; storageFull: the account refused the last upload for space.
 * storage: the account's synced bytes against its plan, once known (null before, or from a server without the route).
 */
export type SyncView = { status: SyncStatus; filesWaiting: number; storageFull: boolean; storage?: { used: number; limit: number } | null };

/** This PC's sync, as the Account page shows it. */
export type SyncStatus =
  | { mode: 'off' }
  | { mode: 'paused'; reason: 'signed-out' }
  | { mode: 'idle'; lastSyncedAt: number | null }
  | { mode: 'syncing' }
  | { mode: 'offline'; retryAt: number }
  | { mode: 'error'; message: string };

/** Who is signed in, as the window sees it: never tokens. */
export type AccountInfo =
  | { state: 'signed-out'; error?: string }
  | { state: 'signing-in' }
  | { state: 'signed-in'; userId: string; email: string; name: string; avatar: string | null };

/** One Google Calendar event. Times are ms; an all-day event runs local midnight to midnight (end exclusive). */
export type CalendarEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  link: string;
  location?: string;
  description?: string; // plain text as Google has it, at most 2000 characters
};

/** An event to add. For an all-day one, start and end are the local midnights of the first day and the day after the last. */
export type NewEvent = { title: string; allDay: boolean; start: number; end: number };

export type CalendarError = 'signed-out' | 'not-connected' | 'needs-reconnect' | 'offline' | 'failed';
export type RangeResult = { events: CalendarEvent[] } | { error: CalendarError };
export type AddResult = { event: CalendarEvent } | { error: CalendarError };

/** The Google Calendar connection as the window sees it: never tokens. */
export type ConnectorsInfo =
  | { state: 'signed-out' }
  | { state: 'disconnected'; error?: string }
  | { state: 'connecting' }
  | { state: 'connected'; email: string }
  | { state: 'needs-reconnect' };

/** What the Today's calendar card gets. */
export type TodayResult = RangeResult;

/** The built-in provider as the Transcription page shows it. */
export type LocalStatus = {
  available: boolean; // an engine build exists for this CPU
  engine: boolean;
  models: Record<ModelId, boolean>;
  recommended: ModelId;
  diskBytes: number;
  job: { modelId: ModelId; phase: 'engine' | 'model'; received: number; total: number } | null;
  runtimeMissing: boolean; // the Microsoft Visual C++ runtime the engine needs isn't installed
};

export type TestResult = { ok: true; ms: number; language: string | null } | { ok: false; error: string };

/** Making a note's polished audio: why not, when it did not work. */
export type MakeResult =
  | { ok: true }
  | { ok: false; reason: 'no-transcript' | 'signed-out' | 'offline' | 'quota' | 'storage-full' | 'not-synced' | 'failed'; resetsAt?: string };
/** Cloning the user's voice from their own notes on this PC. */
export type CloneResult = VoiceState | { error: 'few-notes' | 'unavailable' | 'needs-paid-plan' | 'failed' };

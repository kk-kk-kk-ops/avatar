"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { RealtimeChannel } from "@supabase/supabase-js";
import {
  DisconnectReason,
  Room as LiveKitRoom,
  RoomEvent,
  Track,
  TrackEvent,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client";
import { createClient } from "@/lib/supabase/client";
import {
  POSITION_TRANSPORT,
  MOVE_SEND_INTERVAL_MS,
  USE_LEGACY_INTERPOLATION,
} from "@/lib/positionTransport";
import {
  createIndigoPositionClient,
  type IndigoPositionClient,
  type MovePayload,
} from "@/lib/indigoPositionClient";
import BugReportModal from "@/components/BugReportModal";
import { useVersionWatcher } from "@/components/VersionWatcherProvider";
import {
  BUILD_GENERATION,
  DEPLOYMENT_ID,
  recordMandatoryReloadAttempt,
} from "@/lib/versionWatcher";
import { useLocale } from "@/lib/i18n/LocaleContext";
import { translate, type Locale } from "@/lib/i18n/translations";
import { applyNoiseFilterProcessor } from "@/lib/audio/noiseFilterProcessor";
import { useSessionGuard } from "@/lib/useSessionGuard";
import { SCREEN_SHARE_PUBLISH_OPTIONS } from "@/lib/screenShareProfiles";
import {
  CAMERA_CAPTURE_OPTIONS,
  CAMERA_PUBLISH_OPTIONS,
} from "@/lib/cameraSettings";
import {
  PlayerState,
  PresenceStatus,
  PRESENCE_STATUS_COLORS,
  PRESENCE_STATUS_LABELS,
  MAP_WIDTH,
  MAP_HEIGHT,
  AVATAR_HITBOX_WIDTH,
  AVATAR_HITBOX_HEIGHT,
  CAR_HITBOX_HEIGHT,
  DESKTOP_AUTO_LOGOUT_SECONDS,
  DESKTOP_AUTO_AWAY_SECONDS,
  MOBILE_AUTO_LOGOUT_SECONDS,
  MOVE_SPEED,
  MESSAGE_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  findMeetingZoneId,
  isPointInZoneWithMargin,
  rectIntersectsObstacle,
  rectIntersectsRect,
  resolveSpawnPosition,
  PROXIMITY_RADIUS,
  AVATAR_RADIUS,
  NEW_ITEM_SIZE,
  Obstacle,
  MeetingZone,
  WarpPoint,
  PlacedObject,
  LogoZone,
  Rect,
  WARP_POINT_RADIUS,
  DEFAULT_OBSTACLES,
  DEFAULT_MEETING_ZONES,
  AVATAR_IMAGES,
  CAR_IMAGES,
  getCarMoveSpeedMultiplier,
  Room,
  getAvatarSpritePath,
  type MaintenanceSettings,
  isMaintenanceActive,
  isMaintenanceScheduled,
  formatMaintenanceDateTime,
  type AvatarMode,
  USER_ICON_ALLOWED_MIME_TYPES,
  USER_ICON_MAX_UPLOAD_BYTES,
  getAvatarDisplayMode,
  PLANS,
  type PlanId,
} from "@/lib/types";
import Avatar, { type AvatarHandle } from "./Avatar";
import AvatarPicker from "./AvatarPicker";
import CarPicker from "./CarPicker";
import TouchControls from "./TouchControls";
import MicButton from "./MicButton";
import AnnouncementButton from "./AnnouncementButton";
import RecordButton from "./RecordButton";
import TelopButton from "./TelopButton";
import RemoteAudio from "./RemoteAudio";
import RemoteVideo from "./RemoteVideo";
import VideoTile from "./VideoTile";
import ScreenShareButton from "./ScreenShareButton";
import VideoCallButton from "./VideoCallButton";
import LeaveRoomButton from "./LeaveRoomButton";
import RoomListSidebar from "./RoomListSidebar";
import RoomJoinSidebar from "./RoomJoinSidebar";
import GlobyLogo from "./GlobyLogo";
import GlobyHeaderBar from "./GlobyHeaderBar";
import { collectRoomListCards, type RoomListResult } from "@/lib/roomListEntries";
import {
  uploadRawChatImageWithProgress,
  validateChatImageFile,
} from "./uploadChatImage";
import { deleteUserIconClient, uploadUserIconClient } from "./uploadUserIcon";
import { DAILY_IMAGE_UPLOAD_LIMIT } from "@/lib/types";
import { checkMemberRoomAccess } from "@/lib/checkMemberRoomAccess";
import {
  getHasUnreadAnnouncements,
  replaceRoomLogo,
  resetRoomLogo,
} from "@/app/admin/actions";
import { uploadRoomLogoRawImageClient } from "@/lib/uploadRoomLogo";
import { performLogout } from "@/components/auth/LogoutButton";

// 管理画面モーダル化 M-1(2026-11)。管理者がボタンを押すまでチャンクを
// 読み込ませないため、next/dynamicでモジュールスコープに定義する
// (AvatarSpaceLoader.tsxと同じ方式)。showAdminOccupantsModalがtrueに
// なって初めて下のJSXでレンダリングされ、その時点で初めてfetchされる。
const AdminOccupantsModal = dynamic(
  () => import("@/components/AdminOccupantsModal"),
  { ssr: false },
);

// 管理画面モーダル化 M-3(2026-11)。招待URL・招待者名・ルームデザインの
// 表示・変更。AdminOccupantsModal(M-1・M-2、在室者・強制退出・BAN解除)
// とは別のモーダルにして、既存のものには一切触れない。
const AdminInviteRoomModal = dynamic(
  () => import("@/components/AdminInviteRoomModal"),
  { ssr: false },
);

// 管理画面モーダル化 M-4(2026-11)。契約プラン・支払い方法・請求履歴。
// M-1・M-3と同じ方針で、管理者がボタンを押すまでチャンクを読み込ませない。
const AdminBillingModal = dynamic(
  () => import("@/components/AdminBillingModal"),
  { ssr: false },
);

// 管理画面モーダル化 M-5(2026-11)。お知らせの一覧・既読操作。
// M-1・M-3・M-4と同じ方針で、管理者がボタンを押すまでチャンクを
// 読み込ませない。
const AdminAnnouncementsModal = dynamic(
  () => import("@/components/AdminAnnouncementsModal"),
  { ssr: false },
);

const COLORS = [
  "#F97316",
  "#3B82F6",
  "#22C55E",
  "#EC4899",
  "#A855F7",
  "#EAB308",
  "#14B8A6",
];

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

// 入室の仕組みの作り替え 段階E-5-1b(2026-11-25)。入室前の名前欄の
// 入力途中の文字を、カード切り替え(keyによる再マウント)で消えないよう
// 一時的に覚えておく。ブラウザのsessionStorageを使う(タブを閉じると
// 消える。共用パソコンで次に使う人に前の人の名前が残らないようにする
// ため、profiles.display_nameと同じDB保存やlocalStorageは使わない)。
// キーにユーザーIDを含め、同じブラウザ・同じタブでも別ユーザーの
// 入力が混ざらないようにする。sessionStorageが使えない環境(プライベート
// ウィンドウ等)でも画面が壊れないよう、必ずtry/catchで囲む。
const NAME_DRAFT_KEY_PREFIX = "globy-lobby-name-draft:";

function readNameDraft(userId: string): string | null {
  try {
    return window.sessionStorage.getItem(`${NAME_DRAFT_KEY_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

function saveNameDraft(userId: string, value: string) {
  try {
    window.sessionStorage.setItem(`${NAME_DRAFT_KEY_PREFIX}${userId}`, value);
  } catch {
    // 保存できなくても動作自体には影響しない(既定値のまま進む)
  }
}

function clearNameDraft(userId: string) {
  try {
    window.sessionStorage.removeItem(`${NAME_DRAFT_KEY_PREFIX}${userId}`);
  } catch {
    // 削除できなくても動作自体には影響しない
  }
}

// サイドバーのタブ切替(参加者/チャット/通知/設定)用の線画アイコン。
// アイコンフォント等のライブラリは使わず、白線(currentColor)のみの
// シンプルなインラインSVGで揃える。
function TabIconBell({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12 3a5 5 0 0 0-5 5v3.5c0 .9-.35 1.76-.98 2.4L4.7 15.2a1 1 0 0 0 .7 1.7h13.2a1 1 0 0 0 .7-1.7l-1.32-1.3a3.4 3.4 0 0 1-.98-2.4V8a5 5 0 0 0-5-5Z" />
      <path d="M9.5 18.5a2.5 2.5 0 0 0 5 0" />
    </svg>
  );
}

function TabIconPerson({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="8" r="3.3" />
      <path d="M5 19.5c0-3.5 3-5.8 7-5.8s7 2.3 7 5.8" />
    </svg>
  );
}

function TabIconChat({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-4 3.2V16H6a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

// 手描きの単一pathだと中心がずれやすいため、歯を(12,12)中心の回転
// transformで均等配置する方式にし、確実に歯車の中心と丸の中心が
// 揃うようにしている。
const GEAR_TOOTH_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

function TabIconGear({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {GEAR_TOOTH_ANGLES.map((deg) => (
        <rect
          key={deg}
          x="10.9"
          y="1.6"
          width="2.2"
          height="3.2"
          rx="0.6"
          transform={`rotate(${deg} 12 12)`}
        />
      ))}
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

// ワープのチャンネル(A/B/C)ごとの表示色(半透明)。app/master/
// TemplateEditor.tsxにも同じ内容を別途持たせている(lib/types.tsは
// Tailwindのcontentスキャン対象外のため、クラス文字列はcomponents/**・
// app/**の中にそのまま書く必要がある)。
function warpChannelClasses(channel: "A" | "B" | "C" | "D"): string {
  switch (channel) {
    case "A":
      return "border-red-400 bg-red-500/30";
    case "B":
      return "border-yellow-400 bg-yellow-400/30";
    case "C":
      return "border-blue-400 bg-blue-500/30";
    case "D":
      return "border-green-400 bg-green-500/30";
  }
}

// 画像添付メッセージ送信中の進み具合(アップロード+圧縮)を、DM・
// グループ共通の1本のパーセンテージにまとめる(2026-12-03、運営者の
// 依頼で「圧縮中」「アップロード中」の文言を消し、◯%とバーだけにする
// ため)。1枚の中ではアップロードを0〜80%・圧縮(サーバー側、進捗が
// 取得できないため疑似的に進める)を80〜100%に割り当て、複数枚の時は
// それをtotal枚ぶんの1本のバーに均等割りする。
function computeImageSendOverallPercent(
  index: number,
  total: number,
  phase: "uploading" | "compressing",
  percent: number,
): number {
  const withinItem = phase === "uploading" ? percent * 0.8 : 80 + percent * 0.2;
  const overall = ((index + withinItem / 100) / total) * 100;
  return Math.min(100, Math.max(0, Math.floor(overall)));
}

// チャットの固定絵文字リアクション(5種類)。DB側のcheck制約
// (chat_message_reactions_emoji_check)と同じ値を維持すること。
const REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "👏"] as const;

type ChatReaction = { userId: string; emoji: string };

// トークに付いた複数人分のリアクション(1人1件)を、絵文字ごとに
// 件数集計する(誰が押したかはUIに出さないため、集計後の形だけ持てば
// 十分)。
type GroupedReaction = { emoji: string; count: number; mine: boolean };
function groupChatReactions(
  reactions: ChatReaction[],
  myUserId: string | null,
): GroupedReaction[] {
  const order: string[] = [];
  const counts = new Map<string, { count: number; mine: boolean }>();
  for (const r of reactions) {
    const entry = counts.get(r.emoji);
    if (entry) {
      entry.count += 1;
      if (r.userId === myUserId) entry.mine = true;
    } else {
      counts.set(r.emoji, { count: 1, mine: r.userId === myUserId });
      order.push(r.emoji);
    }
  }
  return order.map((emoji) => ({ emoji, ...counts.get(emoji)! }));
}

// renderTextWithMentionsと対になる、送信テキストからのメンション対象抽出。
// 判定条件(直後が空白or文字列終端)を完全に揃えることで、「表示上ハイライト
// された@メンションと、実際に通知が作られる@メンションが食い違う」ことが
// 無いようにしている。
function extractGroupMentions(
  text: string,
  members: { userId: string; displayName: string }[],
): { everyone: boolean; userIds: string[] } {
  const everyone = /@全員(?=\s|$)/.test(text);
  const userIds = new Set<string>();
  for (const m of members) {
    const escaped = m.displayName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`@${escaped}(?=\\s|$)`).test(text)) {
      userIds.add(m.userId);
    }
  }
  return { everyone, userIds: Array.from(userIds) };
}

// DM版のextractGroupMentions。DMは相手が1人だけなので判定はシンプルに
// 「本文中に@<相手の表示名>が(直後が空白or文字列終端の形で)含まれるか」
// だけでよい。判定条件はextractGroupMentions/renderTextWithMentionsと揃える。
function extractDmMention(text: string, peerName: string | null): boolean {
  if (!text || !peerName) return false;
  const escaped = peerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`@${escaped}(?=\\s|$)`).test(text);
}

// 文字起こし機能(sherpa-onnx、ローカルWASM音声認識)の対応判定(2026-10)。
// 以前はWeb Speech API(webkitSpeechRecognition)に依存していたため
// Chrome・Edgeのみに絞っていたが、ブラウザ内蔵のクラウド音声認識が
// network エラーで機能しなくなる事例が発生し(2026-10報告)、モデルを
// 自前でWebAssembly上で動かす方式に置き換えた。これはWeb Speech APIの
// ようなブラウザ・エンジン依存が無く、WebAssembly+マイク入力さえ使えれば
// 動くため、UAでのブラウザ限定は不要になった。
function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  return (
    typeof (window as any).WebAssembly === "object" &&
    !!navigator.mediaDevices
  );
}

// sherpa-onnxのVAD+オフライン認識モデルは16kHz固定のため、マイクの実際の
// サンプルレートがそれと異なる場合に単純な間引き平均でダウンサンプリング
// する(sherpa-onnx公式のWASMデモと同じ実装)。
function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number,
): Float32Array {
  if (inputSampleRate === outputSampleRate) {
    return buffer;
  }
  const ratio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

// ---- sherpa-onnxモデルの先読みタイミング判定(2026-10追加) ----
// ログイン直後の自動先読み(通信量が発生する)は、スマホ・データセーバー
// ONの回線では行わない(利用者が意図していない通信量を消費しないため)。
// 会議室に入った時・録画ボタンを押した時は、どちらも明確な利用意図がある
// とみなし、この判定に関わらず常にダウンロード・初期化を行う。
function isMobileLikeDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaData = (navigator as any).userAgentData;
  if (uaData && typeof uaData.mobile === "boolean") return uaData.mobile;
  return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}
function isSaveDataEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  return !!(navigator as any).connection?.saveData;
}
function shouldAutoPrefetchSherpaOnLogin(): boolean {
  return !isMobileLikeDevice() && !isSaveDataEnabled();
}

// ページの初期表示が落ち着いてから(load後、かつアイドルタイミングで)
// コールバックを呼ぶ。画面表示を妨げないようにするため。
// requestIdleCallback未対応環境(Safari等)ではsetTimeoutで代用する。
function runSherpaPrefetchWhenIdle(callback: () => void) {
  if (typeof window === "undefined") return;
  const schedule = () => {
    const ric = (window as any).requestIdleCallback;
    if (typeof ric === "function") {
      ric(() => callback(), { timeout: 5000 });
    } else {
      setTimeout(callback, 2000);
    }
  };
  if (document.readyState === "complete") {
    schedule();
  } else {
    window.addEventListener("load", schedule, { once: true });
  }
}

// ---- sherpa-onnxモデルファイルのIndexedDBキャッシュ(2026-10追加) ----
// 「既にダウンロード済みなら何もしない」「途中で中断されても続きから
// 再開できる」を実現するため、通常のブラウザHTTPキャッシュに頼らず、
// 自前でIndexedDBへ断片(4MBごと)保存しながらダウンロードする。完了後は
// このIndexedDBの内容からBlobを組み立て、Module.locateFileにはこの
// BlobのURL(URL.createObjectURL)を渡す(=Emscripten側のグルーJSが
// ネットワークへ再度アクセスすることはない)。
const SHERPA_DB_NAME = "globy-sherpa-onnx-cache";
const SHERPA_DB_STORE = "kv";
function openSherpaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB is unavailable"));
      return;
    }
    const req = indexedDB.open(SHERPA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(SHERPA_DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function sherpaIdbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHERPA_DB_STORE, "readonly");
    const req = tx.objectStore(SHERPA_DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}
function sherpaIdbSet(
  db: IDBDatabase,
  key: string,
  value: unknown,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHERPA_DB_STORE, "readwrite");
    tx.objectStore(SHERPA_DB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
type SherpaFileMeta = {
  downloadedBytes: number;
  totalBytes: number | null;
  complete: boolean;
  chunkCount: number;
};
// 指定URLのファイルをIndexedDBへ断片保存しながらダウンロードする。既に
// 完全にダウンロード済みなら保存済みの内容からBlobを組み立てて即座に
// 返す(ネットワークには触れない)。途中までしか保存されていない場合は
// Rangeリクエストでその続きから再開する(サーバーがRangeに対応していない
// 場合は先頭からやり直す)。
async function downloadSherpaFileWithResume(
  url: string,
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void,
): Promise<Blob> {
  const db = await openSherpaDb();
  const metaKey = `${url}::meta`;
  let meta =
    (await sherpaIdbGet<SherpaFileMeta>(db, metaKey)) ??
    ({
      downloadedBytes: 0,
      totalBytes: null,
      complete: false,
      chunkCount: 0,
    } as SherpaFileMeta);

  const readAllChunks = async (): Promise<Blob[]> => {
    const blobs: Blob[] = [];
    for (let i = 0; i < meta.chunkCount; i++) {
      const b = await sherpaIdbGet<Blob>(db, `${url}::chunk:${i}`);
      if (b) blobs.push(b);
    }
    return blobs;
  };

  if (meta.complete) {
    const blob = new Blob(await readAllChunks());
    onProgress?.(meta.downloadedBytes, meta.totalBytes);
    return blob;
  }

  const init: RequestInit & { priority?: "high" | "low" | "auto" } = {
    headers: meta.downloadedBytes > 0
      ? { Range: `bytes=${meta.downloadedBytes}-` }
      : {},
    // Fetch Priority API。未対応ブラウザでは単に無視される。ログイン時の
    // バックグラウンド先読みが画面表示を邪魔しないようにするため。
    priority: "low",
  };
  const response = await fetch(url, init);
  if (!response.ok && response.status !== 206) {
    throw new Error(`sherpa-onnx fetch failed: ${response.status}`);
  }
  if (meta.downloadedBytes > 0 && response.status !== 206) {
    // サーバーがRangeに対応しておらず先頭から200で返ってきた場合、保存済み
    // の断片を信用せずゼロから積み直す。
    meta = {
      downloadedBytes: 0,
      totalBytes: null,
      complete: false,
      chunkCount: 0,
    };
  }

  const contentRange = response.headers.get("content-range");
  const contentLength = response.headers.get("content-length");
  let total = meta.totalBytes;
  if (contentRange) {
    const m = /\/(\d+)$/.exec(contentRange);
    if (m) total = Number(m[1]);
  } else if (contentLength) {
    total = meta.downloadedBytes + Number(contentLength);
  }

  const flushPending = async (pending: Uint8Array[]) => {
    if (pending.length === 0) return;
    const blob = new Blob(pending as BlobPart[]);
    await sherpaIdbSet(db, `${url}::chunk:${meta.chunkCount}`, blob);
    meta.chunkCount += 1;
    meta.totalBytes = total;
    await sherpaIdbSet(db, metaKey, { ...meta, complete: false });
  };

  const reader = response.body?.getReader();
  if (!reader) {
    // ストリーミング非対応環境向けのフォールバック。
    const blob = await response.blob();
    meta.downloadedBytes += blob.size;
    onProgress?.(meta.downloadedBytes, total);
    await flushPending([new Uint8Array(await blob.arrayBuffer())]);
  } else {
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending.push(value);
      pendingBytes += value.byteLength;
      meta.downloadedBytes += value.byteLength;
      onProgress?.(meta.downloadedBytes, total);
      // 4MBごとにIndexedDBへ反映する(途中で閉じられても再開できるように
      // するため。毎回保存すると重いのでここで間引く)。
      if (pendingBytes > 4 * 1024 * 1024) {
        await flushPending(pending);
        pending = [];
        pendingBytes = 0;
      }
    }
    await flushPending(pending);
  }

  meta.totalBytes = total;
  meta.complete = true;
  await sherpaIdbSet(db, metaKey, meta);
  onProgress?.(meta.downloadedBytes, total);
  return new Blob(await readAllChunks());
}

// 画面録画機能の対応判定(2026-10追加)。getDisplayMedia・MediaRecorderは
// Web Speech APIよりも対応ブラウザが広い(Firefox等でも使える)ため、
// こちらは単純な機能検出のみで判定する(UA判定は行わない)。
function isScreenRecordingSupported(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return false;
  }
  return (
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === "function" &&
    typeof (window as any).MediaRecorder !== "undefined"
  );
}

// 録画・文字起こしのローカル保存ファイル名に使う日時スタンプ
// (YYYYMMDD-HHmm)。動画・テキストで共通の時刻にするため1箇所にまとめる。
function formatSaveStamp(): string {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
}

// Blobをローカルファイルとしてダウンロードさせる(サーバー・DBには送らない)。
// beforeunload/pagehide中に呼ぶ場合、revokeObjectURLは呼ばない(ページが
// 閉じる途中でURLを解放すると、ダウンロードが開始する前にキャンセルされる
// 環境があるため)。
function downloadBlob(blob: Blob, filename: string, keepUrl = false): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (!keepUrl) {
    URL.revokeObjectURL(url);
  }
}

// グループチャット・DMの@メンション表示用。テキスト中の「@全員」「@<相手
// の表示名>」を藍色でハイライトする(入力中のオーバーレイ・送信済み
// メッセージの吹き出し表示、両方で共有する)。表示名の直後が空白または
// 文字列終端の場合のみマッチさせることで、「@k.k」の後に文字を続けて
// 打った場合(例: 「@k.kさん」)は途中まで一致させずデフォルト色に戻す
// (仕様上の要件)。表示名が別の表示名の接頭辞になっているケースを誤って
// 短い方でマッチさせないよう、長い名前から先に試す。
function renderTextWithMentions(
  text: string,
  mentionNames: string[],
): React.ReactNode {
  if (!text || mentionNames.length === 0) return text;
  const escaped = mentionNames
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`@(?:${escaped.join("|")})(?=\\s|$)`, "g");
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    parts.push(
      <span key={key++} className="text-indigo-400">
        {match[0]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function randomColor() {
  return COLORS[Math.floor(Math.random() * COLORS.length)];
}

// 画面共有・ビデオ通話の残り時間(秒)を「◯分◯秒」表示に整形する。
function formatRemainingTime(remainingSeconds: number, locale: Locale): string {
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  return translate(locale, "common.minutesSeconds", {
    minutes: String(minutes),
    seconds: String(seconds),
  });
}

// DMメッセージ一覧のスクロール位置が最下部付近(閾値px以内)かどうかを判定する。
function isDmScrollNearBottom(el: HTMLDivElement, thresholdPx = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= thresholdPx;
}

// 参加者一覧の最終メッセージ時刻表示用に「HH:MM」形式へ整形する。
const INTL_LOCALE: Record<Locale, string> = { ja: "ja-JP", en: "en-US" };
function formatDmClockTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  return date.toLocaleTimeString(INTL_LOCALE[locale], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// チャットタブの一覧用。当日なら時刻のみ、それ以前は日付(M/D)を表示する
// (ログインをまたいで数日〜数ヶ月前の履歴も並ぶため、時刻だけでは
// いつのやり取りか分からなくなるのを防ぐ)。
function formatDmListTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) return formatDmClockTime(iso, locale);
  return date.toLocaleDateString(INTL_LOCALE[locale], {
    month: "numeric",
    day: "numeric",
  });
}

// 個々のトーク(メッセージ吹き出し)の送信時刻表示用。当日なら今まで通り
// 時刻のみ、それより前の日付なら「9/1(火) 23:30」のように日付・曜日を
// 添える(2026-09報告: 日付をまたいだ履歴を見返す際、時刻だけだと
// いつのメッセージか分からなかったため)。
const WEEKDAY_LABELS: Record<Locale, string[]> = {
  ja: ["日", "月", "火", "水", "木", "金", "土"],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
};
function formatDmMessageTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) return formatDmClockTime(iso, locale);
  const weekday = WEEKDAY_LABELS[locale][date.getDay()];
  return `${date.getMonth() + 1}/${date.getDate()}(${weekday}) ${formatDmClockTime(iso, locale)}`;
}

// 通知一覧のメンション本文プレビュー用。30文字を超える場合は30文字+「...」
// に省略する。
function truncateForPreview(text: string, maxLength = 30): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

// ---- 全体表示(2026-12追加) ----
// 「全体の範囲」:カメラ境界があればそれ、無ければ地図全体。
function getFullMapRange(
  boundary: Rect | null,
  mapSize: { width: number; height: number },
): Rect {
  return boundary ?? { x: 0, y: 0, width: mapSize.width, height: mapSize.height };
}

// 全体表示の倍率の下限(範囲全体が画面に収まる倍率)と上限(下限か、
// 通常時のカメラ倍率かの大きい方。範囲が狭い時に通常よりさらに拡大
// できすぎないようにする)。
function getFullMapScaleBounds(
  range: Rect,
  viewportWidth: number,
  viewportHeight: number,
  normalScale: number,
): { fitScale: number; maxScale: number } {
  const fitScale =
    range.width > 0 && range.height > 0
      ? Math.min(viewportWidth / range.width, viewportHeight / range.height)
      : normalScale;
  return { fitScale, maxScale: Math.max(fitScale, normalScale) };
}

// 全体表示の表示位置(範囲の中に収める。画面の方が広い軸は範囲を中央に
// 置く=位置はマイナスになってよい)。rAFループ(DOM直接操作)とJSX側の
// 初期値計算の両方から呼ぶ、refやstateに依存しない純粋な関数。
function computeFullMapCamera(
  scale: number,
  camX: number,
  camY: number,
  range: Rect,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const viewW = scale > 0 ? viewportWidth / scale : range.width;
  const viewH = scale > 0 ? viewportHeight / scale : range.height;
  const x =
    viewW >= range.width
      ? range.x + range.width / 2 - viewW / 2
      : Math.min(Math.max(camX, range.x), range.x + range.width - viewW);
  const y =
    viewH >= range.height
      ? range.y + range.height / 2 - viewH / 2
      : Math.min(Math.max(camY, range.y), range.y + range.height - viewH);
  return { x, y };
}

// 画面共有開始時点の最初の1フレームを、選択前プレビュー用の軽量な
// JPEG dataURLとして切り出す。取得に失敗した場合はnullを返す
// (プレビューが出ないだけで、選択視聴自体は引き続き可能)。
async function captureFirstFrame(
  mediaStreamTrack: MediaStreamTrack,
): Promise<string | null> {
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([mediaStreamTrack]);
    await video.play();
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        video.onloadeddata = () => resolve();
      });
    }
    const targetWidth = 160;
    const scale = targetWidth / (video.videoWidth || targetWidth);
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = Math.round((video.videoHeight || 90) * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.6);
  } catch {
    return null;
  }
}

type Props = {
  initialName?: string;
  rooms: Room[];
  maxPeoplePerRoom: number;
  // プランごとの画面共有1日あたり利用可能時間(分)。nullは無制限。
  // 毎日4:00にリセットされる累積(daily_usageテーブル)と比較して
  // 残り時間を算出する。
  screenShareDailyMinutes: number | null;
  // プランごとのビデオ通話1日あたり利用可能時間(分)。nullは無制限。
  // 画面共有と全く同じ仕組み(daily_usageテーブル、kind='video_call')。
  videoCallDailyMinutes: number | null;
  // プランごとの音声通話1日あたり利用可能時間(分)。nullは無制限。
  // 画面共有・ビデオ通話と全く同じ仕組み(daily_usageテーブル、
  // kind='voice_call')。「音声通話中」はマイクON かつ 近くに人がいる
  // (eligiblePeerIds.length > 0)状態として計測する。
  voiceCallDailyMinutes: number | null;
  // プランごとの画面録画・自動文字起こし機能の利用可否(Freeのみfalse)。
  recordingEnabled: boolean;
  // プランごとのチャット画像1日あたり送信量上限(バイト、圧縮後の本文画像+
  // サムネイル合計)。画面共有等と同じくdaily_usageテーブル(kind=
  // 'image_bytes')・毎日4:00リセット。送信前チェック(UX向上目的、すり抜け
  // 防止の本体はサーバー側のapp/api/chat/compress-image/route.ts)に使う。
  dailyImageBytesLimit: number;
  isAccountAdmin: boolean;
  isMaster: boolean;
  // 段階E-4(2026-11-25)。「マスター画面へ」ボタン(入室前の左サイドバー・
  // 会議室内の設定パネル)を出すためだけの目印。isMasterはメンテナンス中の
  // 入室ブロック除外(:7459・:11435付近)にも使われているため、ボタンの
  // 表示条件だけをここで分離する(他人のルームの中でisMaster自体を
  // trueにすると、運営者としての扱い〈メンテナンス中でも入れる等〉が
  // 効いてしまうため、isMasterの意味は変えない)。未指定時はfalse扱い。
  showMasterPanelLink?: boolean;
  // アバターの表示サイズ(px、正方形)。マスター画面で設定できる
  // app_settings.avatar_size_pxの値。未指定時はAvatar側のデフォルトを使う。
  avatarSizePx?: number;
  // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
  // /?room=ルームID(段階D-3で作る入口)経由で来た場合のみtrueになる。
  // 省略時(false)は、以下の全ての分岐で今までどおりの動き(通常・
  // viewOnly)になる。
  isMemberEntry?: boolean;
  // メンテナンス予告・強制退出機能(2026-09追加)。app_settingsの
  // maintenance_*列をページ表示時点のスナップショットとして渡す
  // (入室後は別途ポーリングで最新値を取り直す。詳細は下の
  // メンテナンス監視effect参照)。
  maintenanceEnabled?: boolean;
  maintenanceStartsAt?: string | null;
  maintenanceEndsAt?: string | null;
  // アカウントに保存されている言語設定(profiles.locale)。ログイン画面の
  // クッキーとズレている場合、この値(アカウント側)を優先して同期する
  // (下の言語設定の同期effect参照)。
  initialProfileLocale?: Locale;
  // アカウントに保存されている表示方式・アイコン画像(profiles.avatar_mode/
  // avatar_icon_url、2026-10追加)。入室時・設定タブを開いた時点の初期値に
  // 使う(アバタースプライトの選択自体は従来通りDBに保存しないため、
  // ここでは"icon"選択時の情報のみ引き継ぐ)。
  initialAvatarMode?: AvatarMode;
  initialAvatarIconUrl?: string | null;
  // 無効化された招待URL(他人の招待URLが再発行等で無効になった後に
  // 踏んだ場合)を踏んだ後、ログイン済みの人が自分自身のロビーに合流
  // した時に表示する初期エラー文言(2026-11追加)。roomJoinErrorの
  // 初期値として使う。
  initialRoomJoinError?: string;
  // 管理画面モーダル化 M-4(2026-11)。会議室内の請求モーダルから決済・
  // 請求ポータルへ移り、app/billing/return経由で戻ってきた直後に表示
  // する結果通知("checkout_success"=決済完了、"portal_returned"=
  // 請求ポータルから戻った)。initialRoomJoinErrorとは別の状態として
  // 扱う(エラー表示のスタイルを流用しないため)。
  initialBillingNotice?: "checkout_success" | "portal_returned";
  // 入室の仕組みの作り替え 段階E-5-1(2026-11-24)。入室前の画面の左側
  // (スマホでは上側)に出すルームの一覧。未指定の場合は一覧を出さず、
  // 従来どおりroomsの1件だけの表示になる。
  roomListResult?: RoomListResult;
};

export default function AvatarSpace({
  initialName,
  rooms,
  maxPeoplePerRoom,
  screenShareDailyMinutes,
  videoCallDailyMinutes,
  voiceCallDailyMinutes,
  recordingEnabled,
  dailyImageBytesLimit,
  isAccountAdmin,
  isMaster,
  showMasterPanelLink = false,
  avatarSizePx,
  isMemberEntry,
  maintenanceEnabled: initialMaintenanceEnabled,
  maintenanceStartsAt: initialMaintenanceStartsAt,
  maintenanceEndsAt: initialMaintenanceEndsAt,
  initialProfileLocale,
  initialAvatarMode,
  initialAvatarIconUrl,
  initialRoomJoinError,
  initialBillingNotice,
  roomListResult,
}: Props) {
  // ログインセッションを持つSupabaseクライアント。map_layoutテーブルのRLSを
  // 「認証済みユーザーのみ」に絞れるよう、認証操作(ログイン/ログアウト)と
  // 同じクライアント生成関数を使う(以前は素のcreateClientを使っており、
  // auth.uid()がRLS側で常にnullになっていた)。useStateの遅延初期化で
  // マウント時に一度だけ生成する。
  const [supabase] = useState(() => createClient());

  // 入室の仕組みの作り替え 段階E-5-1の見直し(2026-11-24・①A案)。左の
  // カード一覧でルームを切り替える時、ページ全体の読み込み直しではなく
  // Next.jsの画面内の移動(router.replace、履歴を増やさない)にする。
  // pendingRoomIdは押した瞬間に(startTransitionの外で)即座に更新して
  // カードをすぐ強調し、実際の移動(router.replace)はstartTransitionで
  // 包んでisPendingを得る(押した瞬間の「読み込み中」表示・入室ボタンの
  // 無効化に使う)。ルームが変わるとAvatarSpaceLoader側のkeyが変わり
  // コンポーネント自体が作り直されるため、pendingRoomId等のこのstateも
  // 新しいルームのマウント時にリセットされる(明示的なリセット処理は
  // 不要)。
  const router = useRouter();
  const [isRoomSwitchPending, startRoomSwitchTransition] = useTransition();
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const handleSelectRoomCard = useCallback(
    (targetRoomId: string) => {
      setPendingRoomId(targetRoomId);
      startRoomSwitchTransition(() => {
        router.replace(`/?room=${targetRoomId}`);
      });
    },
    [router],
  );

  const { locale, setLocale, t } = useLocale();
  const { setInRoomPollingActive } = useVersionWatcher();
  // ログイン前にブラウザのクッキーで選んだ言語より、アカウントに保存済みの
  // 言語設定(profiles.locale)を優先する。ただしクッキー側が既にenの場合
  // (この場で選んだ、あるいは別タブで既に切り替えた直後など)まで強制的に
  // jaへ戻すと不自然なため、「アカウント側がenの場合だけ適用する」非対称な
  // ルールにしている。
  useEffect(() => {
    if (initialProfileLocale === "en" && locale !== "en") {
      setLocale("en");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // アバター空間ではブラウザ自体の画面拡大縮小(Ctrl+ホイール/
  // トラックパッドのピンチズーム/Ctrl+ +・-・0)を無効にする(2026-10
  // 報告)。スマホのピンチズームはapp/layout.tsxのviewport設定
  // (userScalable: false)で既にサイト全体で無効化済みだが、デスクトップの
  // Ctrl+ホイール等のブラウザズームはviewportメタタグの対象外のため、
  // ここでイベントを捕まえてpreventDefaultする。
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        ["+", "-", "=", "0"].includes(e.key)
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // 一時的なモバイルデバッグ用。URLに?debugConsole=1が付いている場合のみ、
  // erudaという軽量なオンページデバッグコンソール(コンソールログ・
  // ネットワークタブを画面上に表示するツール)を読み込む。Macを使った
  // リモートデバッグ環境が無いスマホ実機でも、その場でログを直接
  // 確認できるようにするための一時的な調査用コードで、通常利用には
  // 一切影響しない(パラメータが無ければ何もしない)。原因調査が終わり
  // 次第この節ごと削除する想定。
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("debugConsole")) {
      return;
    }
    if (document.getElementById("eruda-debug-script")) return;
    const script = document.createElement("script");
    script.id = "eruda-debug-script";
    script.src = "https://cdn.jsdelivr.net/npm/eruda";
    script.onload = () => {
      (window as unknown as { eruda?: { init: () => void } }).eruda?.init();
    };
    document.body.appendChild(script);
  }, []);

  // ---- ルーム(F-2でルーム選択画面を廃止。アカウントにつきルームは1つの
  // 前提のため、rooms[0]をそのまま「確定した」ルームとして扱う) ----
  // Realtimeチャンネル名・map_layoutの検索キーに使う。
  const [roomId] = useState(rooms[0]?.id ?? "");
  const [roomJoinError, setRoomJoinError] = useState<string | null>(
    initialRoomJoinError ?? null,
  );
  // initialRoomJoinErrorを表示した後、アドレスのerrorパラメータだけを
  // 消しておく(2026-11追加)。消さないまま手動で再読み込みすると、
  // 同じ無効な招待の表示が繰り返し出てしまうため。パス・他のパラメータ・
  // #以降は変えない。ページの作り直しを起こさないよう、router.replace
  // ではなくwindow.history.replaceStateを直接呼ぶ(components/
  // AdminInviteRoomModal.tsxの招待URL再発行時の書き換えと同じ方法。
  // Next.js側でpush/replaceStateが上書きされ、ルーターの内部状態だけが
  // 追従する作りであることをnode_modules/next側のコードで確認済み)。
  useEffect(() => {
    if (!initialRoomJoinError) return;
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("error")) return;
    url.searchParams.delete("error");
    window.history.replaceState(null, "", url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 管理画面モーダル化 M-4(2026-11)。app/billing/return経由で戻った
  // 直後の結果通知。initialRoomJoinErrorと同じ考え方で、表示後にアドレス
  // の"billing"パラメータだけを消す。
  const [billingNotice, setBillingNotice] = useState<string | null>(
    initialBillingNotice
      ? initialBillingNotice === "checkout_success"
        ? t("lobby.billingCheckoutSuccess")
        : t("lobby.billingPortalReturned")
      : null,
  );
  useEffect(() => {
    if (!initialBillingNotice) return;
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("billing")) return;
    url.searchParams.delete("billing");
    window.history.replaceState(null, "", url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 入室ボタン押下時のログインセッション確認中フラグ(二重クリック防止)。
  const [isJoining, setIsJoining] = useState(false);
  // 入室前のプレビューに表示するオンライン人数の集計。
  // 自分自身はtrack()しない観測者としてpresenceチャンネルを覗くだけ。
  const [roomOnlineCounts, setRoomOnlineCounts] = useState<
    Record<string, number>
  >({});
  const [joined, setJoined] = useState(false);
  // メンテナンス予告・強制退出機能(2026-09追加)。propsのスナップショット
  // を初期値にし、下のeffectで定期的に最新値へ更新する(マスターが入室中に
  // ON/OFF切り替えても反映されるようにするため)。
  const [maintenance, setMaintenance] = useState<MaintenanceSettings>({
    enabled: initialMaintenanceEnabled ?? false,
    startsAt: initialMaintenanceStartsAt ?? null,
    endsAt: initialMaintenanceEndsAt ?? null,
  });
  // 入室直後のアバター向き別スプライトのプリロードが完了したかどうか。
  // 完了するまでローディング画面を表示し、移動・向き変更操作をロックする。
  const [assetsReady, setAssetsReady] = useState(false);
  const [nameInput, setNameInput] = useState(initialName ?? "");
  // 段階E-5-1b(2026-11-25)。カード切り替え(key変更による再マウント)で
  // 名前欄の入力途中の文字が消えてしまう問題への対応。マウント時に
  // sessionStorageへ保存済みの入力があれば復元する(無ければinitialName
  // のまま)。入室(handleJoin)・ログアウト(handleLogoutButtonClick)の
  // 時にclearNameDraftで消すため、入室後・ログアウト後には残らない。
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (cancelled || !user) return;
      const draft = readNameDraft(user.id);
      if (draft) setNameInput(draft);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 段階E-5-1b(2026-11-25)。入力のたびに(短い間隔でまとめて)
  // sessionStorageへ保存する。authUserIdRefがまだ埋まっていない
  // (マウント直後)場合は何もせず、次の入力時に改めて保存を試みる。
  useEffect(() => {
    const userId = authUserIdRef.current;
    if (!userId) return;
    const timer = window.setTimeout(() => {
      saveNameDraft(userId, nameInput);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [nameInput]);
  const [selectedAvatar, setSelectedAvatar] = useState(AVATAR_IMAGES[0]);
  // 最後に選択していたアバタースプライトをブラウザのlocalStorageに記憶し、
  // 次回のロビー画面でも引き継ぐ(2026-11追加。ノイズ抑制フィルターの
  // 設定と同じ、ブラウザ単位のその場しのぎの保存で十分なため、
  // profiles側のDB保存は行わない)。AVATAR_IMAGESに無い値(過去の選択肢が
  // 削除された等)が保存されていた場合は既定値のまま無視する。
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("globy-last-avatar");
      if (saved && (AVATAR_IMAGES as string[]).includes(saved)) {
        setSelectedAvatar(saved);
      }
    } catch {
      // プライベートウィンドウ等でlocalStorageが使えない場合は既定値のまま
    }
  }, []);
  // アバター/アイコン表示切り替え(2026-10追加)。入室前の時点から
  // 前回保存した選択(profiles.avatar_mode/avatar_icon_url)を引き継ぐ。
  const [selectedAvatarMode, setSelectedAvatarMode] = useState<AvatarMode>(
    initialAvatarMode ?? "avatar",
  );
  const [selectedIconUrl, setSelectedIconUrl] = useState<string | null>(
    initialAvatarIconUrl ?? null,
  );
  // サイドバーの3タブ(参加者/チャット/設定)。設定は以前は別画面の
  // モーダルだったが、サイドバー内のタブへ埋め込む形に変更した。
  const [sidebarTab, setSidebarTab] = useState<
    "participants" | "chat" | "notifications" | "settings"
  >("participants");
  const [settingsNameInput, setSettingsNameInput] = useState("");
  const [settingsAvatar, setSettingsAvatar] = useState(AVATAR_IMAGES[0]);
  const [settingsAvatarMode, setSettingsAvatarMode] =
    useState<AvatarMode>("avatar");
  const [settingsIconUrl, setSettingsIconUrl] = useState<string | null>(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [iconUploadError, setIconUploadError] = useState<string | null>(null);
  const [settingsCar, setSettingsCar] = useState(CAR_IMAGES[0]);
  const [settingsStatus, setSettingsStatus] =
    useState<PresenceStatus>("available");
  const [settingsMessageInput, setSettingsMessageInput] = useState("");
  const [settingsShowMessage, setSettingsShowMessage] = useState(false);
  // アバター選択・「アバター」⇔「アイコン」タブ切り替えの連打対策
  // (2026-10追加)。選択・切り替え直後からこの時間が経つまで次の操作を
  // 受け付けない(操作のたびに即座に反映・配信するため、連打すると
  // 短時間に大量の反映処理・DB書き込みが走ってしまうのを防ぐ)。
  const AVATAR_CHANGE_COOLDOWN_MS = 300;
  const avatarChangeLockedUntilRef = useRef(0);
  const [avatarPickerLocked, setAvatarPickerLocked] = useState(false);
  // アイコン削除の確認ポップアップ(2026-10追加)。
  const [showDeleteIconConfirm, setShowDeleteIconConfirm] = useState(false);
  const [players, setPlayers] = useState<Record<string, PlayerState>>({});
  const playersRef = useRef<Record<string, PlayerState>>({});
  // LiveKitのイベントハンドラ(登録時に一度だけクロージャが作られる)から
  // 常に最新のeligiblePeerIdsを読めるようにするための参照。
  const eligiblePeerIdsRef = useRef<string[]>([]);
  const remoteScreenStreamsRef = useRef<Record<string, MediaStream>>({});
  const [showParticipants, setShowParticipants] = useState(false); // スマホ用:参加者一覧の開閉

  // ---- サイドバーの幅可変(PC版のみ)。リロードで既定幅に戻るシンプルな
  // 実装(永続化はしない)。既定幅はこれまで通り374px、下限はさらに狭く
  // できるよう274px(可変幅導入前の固定幅)、上限は画面幅の50%。
  // (2026-10報告: 以前はSIDEBAR_MIN_WIDTHを既定幅と兼用していたため、
  // 既定より狭くドラッグできなかった。既定幅と下限を分離した。) ----
  const SIDEBAR_DEFAULT_WIDTH = 374; // 既存のPC版固定幅(274px)+100px
  const SIDEBAR_MIN_WIDTH = 274; // 可変幅導入前の固定幅まで狭められるようにする
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const sidebarResizeRef = useRef<{ startX: number; startWidth: number } | null>(
    null,
  );
  const handleSidebarResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      sidebarResizeRef.current = { startX: e.clientX, startWidth: sidebarWidth };
    },
    [sidebarWidth],
  );
  const handleSidebarResizeMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = sidebarResizeRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const maxWidth = window.innerWidth * 0.5;
      const next = Math.min(
        Math.max(drag.startWidth + dx, SIDEBAR_MIN_WIDTH),
        maxWidth,
      );
      setSidebarWidth(next);
    },
    [],
  );
  const handleSidebarResizeEnd = useCallback(() => {
    sidebarResizeRef.current = null;
  }, []);
  const [viewport, setViewport] = useState({ width: 0, height: 0 }); // カメラ計算用の表示領域サイズ
  const [micEnabled, setMicEnabled] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  // 全体アナウンス機能(2026-09追加)。物理的な全体アナウンスエリアと
  // 同じ扱いをルーム内どこにいても有効にするヘッダーのトグル。
  // ONにする操作だけ確認ポップアップを挟む(誤操作で全員に音声が
  // 届いてしまうのを防ぐため)。
  const [announcementOn, setAnnouncementOn] = useState(false);
  const [showAnnouncementConfirm, setShowAnnouncementConfirm] = useState(false);
  // LiveKitの意図しない切断→自力再接続時に、ミュート状態を復元するための
  // 参照(RoomEventハンドラのクロージャから常に最新値を読みたいため)。
  const micEnabledRef = useRef(false);
  useEffect(() => {
    micEnabledRef.current = micEnabled;
  }, [micEnabled]);
  // ノイズ抑制フィルター(マイクのキーボード打鍵音等を抑える機能)の
  // ON/OFF(2026-10追加、設定画面のチェックボックスで切り替える)。効果の
  // 感じ方・相性が環境によって分かれるため、ビルド時の一律ON/OFFではなく
  // ユーザーごとにその場で切り替えられるようにした。ブラウザのlocalStorage
  // に保存し、次回以降も同じ設定を維持する(他の参加者には影響しない、
  // 自分のマイクだけの設定のため同期は不要)。
  const [noiseFilterEnabled, setNoiseFilterEnabled] = useState(true);
  const noiseFilterEnabledRef = useRef(true);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("globy-noise-filter-enabled");
      if (saved !== null) setNoiseFilterEnabled(saved === "true");
    } catch {
      // プライベートウィンドウ等でlocalStorageが使えない場合は既定値のまま
    }
  }, []);
  useEffect(() => {
    noiseFilterEnabledRef.current = noiseFilterEnabled;
    try {
      window.localStorage.setItem(
        "globy-noise-filter-enabled",
        String(noiseFilterEnabled),
      );
    } catch {
      // 保存できなくても動作自体に影響はない
    }
    // チェックボックスを切り替えた瞬間、既にマイクONで通話中なら即座に
    // 反映する(次にマイクをON/OFFするまで待たせない)。
    const room = livekitRoomRef.current;
    if (room && micEnabledRef.current) {
      void applyNoiseFilterProcessor(room, noiseFilterEnabled);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noiseFilterEnabled]);

  // 録画中かどうか(2026-10、文字起こし単体のトグルから画面録画機能に
  // 変更)。録画している間だけ、マイクONのChrome/Edge参加者全員の発言が
  // 自動的に文字起こしされ配信される(個別のON/OFFトグルは廃止)。
  // recordingOwnerIdは録画を開始した参加者のid(selfId)で、会議室の鍵と
  // 同じ考え方で「開始した本人以外はボタンを押せない」制御に使う。
  //
  // 2026-10報告のバグ修正: 以前はbroadcast(recording-start/stop)だけで
  // 他の参加者へ伝えていたが、broadcastは「その時点で接続済みの相手」
  // にしか届かず、録画開始後に入室してきた参加者には一切伝わらない
  // ため、後から入ってきた人が録画中でも自分の録画を開始できてしまって
  // いた。lockedMeetingZoneId(会議室の施錠)と同じく、players
  // (presence)側のrecordingOnフィールドから導出することで、入室時の
  // presence同期で誰が録画中かが必ず伝わるようにする。
  const recordingOwner = useMemo(
    () => Object.values(players).find((p) => p.recordingOn) ?? null,
    [players],
  );
  const recordingOwnerId = recordingOwner?.id ?? null;
  const recordingOwnerName = recordingOwner?.name ?? null;
  const recordingOwnerIdRef = useRef<string | null>(null);
  useEffect(() => {
    recordingOwnerIdRef.current = recordingOwnerId;
  }, [recordingOwnerId]);
  const [showRecordConfirm, setShowRecordConfirm] = useState(false);
  const [showBugReportModal, setShowBugReportModal] = useState(false);
  // 録画開始者が録画中に会議エリアから出ようとした時の確認(2026-10
  // 追加)。境界を越える移動そのものをブロックし(壁と同じ扱い、下の
  // conferenceゾーンのforEach内)、それと同時に確認ポップアップを出す。
  // ポップアップ表示中は(横方向も含め)一切移動できないようにする
  // (2026-10報告: 壁際で軸ごとにブロックするだけだと横移動もできなく
  // なってしまったため、ポップアップ表示中は移動そのものを完全に止める
  // 方式に変更)。「いいえ」を選んだ時だけ、押していた移動方向と反対に
  // 10px戻す(壁に張り付いたままにならないように)。壁に当たり続ける間、
  // 毎フレーム出し直さないようexitZonePromptShownRefで一度だけ出す。
  const [showExitZoneWhileRecordingConfirm, setShowExitZoneWhileRecordingConfirm] =
    useState(false);
  const showExitZoneWhileRecordingConfirmRef = useRef(false);
  useEffect(() => {
    showExitZoneWhileRecordingConfirmRef.current =
      showExitZoneWhileRecordingConfirm;
  }, [showExitZoneWhileRecordingConfirm]);
  const exitZonePromptShownRef = useRef(false);
  // ブロックされた瞬間の移動方向(正規化済み単位ベクトル)。「いいえ」を
  // 選んだ時にこの逆方向へ10px戻すために使う。
  const exitBlockDirectionRef = useRef<{ dx: number; dy: number } | null>(
    null,
  );
  // 録画開始者が「退室」ボタンを押した時の確認(2026-10追加)。録画開始者
  // 以外が押した場合はこの確認を挟まず、従来通りそのまま退室する。
  const [showLeaveRoomWhileRecordingConfirm, setShowLeaveRoomWhileRecordingConfirm] =
    useState(false);
  // 録画停止処理中かどうか(2026-10追加)。交互に話す会話だと文字起こしが
  // 追いつかないという報告を受け、停止操作をしてもすぐには確定・保存
  // せず、猶予期間を置いてから保存するようにした。その間、録画ボタンは
  // 「停止処理中」としてdisabledにし、二重に停止操作できないようにする
  // (詳細はstopRecording参照)。
  const [isStoppingRecording, setIsStoppingRecording] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const isStoppingRecordingRef = useRef(false);
  // 録画開始ボタンを押してから、文字起こしパイプラインの準備(マイクの
  // タップ等)が完了するまでtrueにする(2026-10追加、録画開始者のみ)。
  // 「録画中」アイコンへの切り替え・presenceへのrecordingOn反映を、この
  // 準備が終わるまで遅らせることで、録画開始直後の数秒分の発言が文字
  // 起こしされない問題を視覚的に分かるようにする(startRecording参照)。
  const [isPreparingRecording, setIsPreparingRecording] = useState(false);
  // リアルタイム字幕(テロップ)表示のON/OFF(2026-10追加)。録画ボタンの
  // 真下に切り替えアイコンを置く。会議室に入った最初はOFF(非表示)。
  const [showCaptionTelop, setShowCaptionTelop] = useState(false);
  // 録画停止〜ローカル保存完了までの進捗をヘッダーに0→100%として
  // 表示するための状態(2026-10追加、録画開始者のみ)。nullの時は非表示。
  const [recordingStopProgressPercent, setRecordingStopProgressPercent] =
    useState<number | null>(null);
  const recordingStopStartAtRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingTracksRef = useRef<MediaStreamTrack[]>([]);
  const recordingAudioContextRef = useRef<AudioContext | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  // 受信済み字幕(自分の発言も含む。録画中のみ画面下部に字幕として表示し、
  // 録画停止時にまとめてローカルへテキスト保存する)。
  type CaptionLine = {
    id: string;
    senderName: string;
    text: string;
    at: number;
  };
  const [captionLines, setCaptionLines] = useState<CaptionLine[]>([]);
  const captionLinesRef = useRef<CaptionLine[]>([]);
  useEffect(() => {
    captionLinesRef.current = captionLines;
  }, [captionLines]);
  // 2026-10報告のバグ修正: 同じ人が複数のタブ/ウィンドウ(例: 通常ウィンドウ
  // +別アカウントでログインしたプライベートウィンドウを同じPCで開いて
  // いる等)でルームに参加していると、その人の発言が複数のタブで独立に
  // 認識・配信され、送信元ごとのref(lastEmittedTextRef等)による重複排除
  // では防げない(別タブ=別JSの実行環境のため)。ローカル生成・受信
  // どちらも必ずこの関数を経由させ、実際に組み上がった字幕一覧(prev)
  // そのものを見て「直近に同じ発言者・同じ内容が来ていないか」を確認
  // することで、原因を問わず症状レベルで重複を防ぐ。
  const addCaptionLine = useCallback((line: CaptionLine) => {
    setCaptionLines((prev) => {
      const isDuplicate = prev
        .slice(-5)
        .some(
          (existing) =>
            existing.senderName === line.senderName &&
            existing.text === line.text &&
            Math.abs(existing.at - line.at) < 5000,
        );
      if (isDuplicate) return prev;
      return [...prev, line];
    });
  }, []);
  // ---- sherpa-onnx(ローカルWASM音声認識)のロード状態 ----
  // モデル本体(ReazonSpeechの日本語Zipformerモデル+Silero VAD、約175MB)
  // はVercelのデプロイに含めず、Hugging Face上の自分たちのミラー
  // リポジトリ(コミットID固定、2026-10作成)から読み込む。コミットIDを
  // 固定しているため、元リポジトリ(k2-fsa/sherpa-onnx)や自分たちの
  // リポジトリへの今後の変更・削除の影響を受けない。
  const SHERPA_MODEL_BASE =
    "https://huggingface.co/kksjdijabfsr/globy-sherpa-onnx-ja-reazonspeech/resolve/a79dbca570834840a01e4049a4dfc5eb164650d7";
  // downloading: バイト列をダウンロード中(CPU/メモリはほぼ使わない)。
  // initializing: ダウンロード済みのバイト列からWASMモジュールを起動し、
  // VAD・認識器を生成中(CPU/メモリを使う。2026-10報告の要望により、使わ
  // ない人のPCを重くしないため会議室に入るまでこの段階を遅らせる)。
  type SherpaStatus =
    | "idle"
    | "downloading"
    | "initializing"
    | "ready"
    | "error";
  const [sherpaStatus, setSherpaStatus] = useState<SherpaStatus>("idle");
  const [sherpaLoadPercent, setSherpaLoadPercent] = useState(0);
  // 文字起こしの準備状況を他の参加者にも見えるようpresenceに乗せる
  // (2026-10追加、recordingOn等と同じ考え方)。本人のビデオ枠の右下に
  // バッジで表示する(VideoTile参照)。"idle"/"error"はバッジを出さない
  // 仕様のため、その場合はフィールド自体を消す。
  useEffect(() => {
    const self = selfState.current;
    if (!self) return;
    const next =
      sherpaStatus === "downloading" ||
      sherpaStatus === "initializing" ||
      sherpaStatus === "ready"
        ? sherpaStatus
        : undefined;
    if (self.transcriptionStatus === next) return;
    self.transcriptionStatus = next;
    requestPresenceTrack();
    setPlayers((prev) => {
      const current = prev[self.id];
      if (!current) return prev;
      return { ...prev, [self.id]: { ...current, transcriptionStatus: next } };
    });
  }, [sherpaStatus]);
  // ダウンロードのみ(Module初期化は行わない)フェーズのPromise。ログイン
  // 直後の先読みと、会議室入室時・録画開始時の呼び出しが重なっても二重に
  // ダウンロードしないようにする。
  const sherpaPrefetchPromiseRef = useRef<Promise<void> | null>(null);
  // ロード処理(ダウンロード+初期化)全体のPromiseを1つだけ保持し、会議室
  // 入室時の呼び出しと録画開始時の呼び出しが重なっても、初期化を二重に
  // 行わないようにする。
  const sherpaLoadPromiseRef = useRef<Promise<void> | null>(null);
  // 2026-10報告: 専用のWeb Worker内でVAD・認識器を動かす構成を試したが、
  // このWASMビルドが内部で使うpthread用の子Workerを、さらにWorkerの中
  // から(入れ子で)生成する構成がうまく動かず、タイムアウトし続けていた
  // ことが判明したため、メインスレッドで直接動かす構成(動作確認済み)に
  // 戻した。メインスレッドが固まる問題は、音声を10秒分まとめてから処理
  // するバッチ方式(startLocalSpeechPipeline参照)で頻度を下げて軽減する。
  const sherpaModuleRef = useRef<any>(null);
  const sherpaRecognizerRef = useRef<any>(null);
  const sherpaVadRef = useRef<any>(null);
  const sherpaBufferRef = useRef<any>(null);
  // マイク音声を認識モデルに流すためのWeb Audio Graph。
  // 2026-10報告の経緯: 一度は文字起こし専用に`getUserMedia`で独立した
  // マイクストリームを別途取得する方式に変更したが、時間が経つにつれて
  // 録れる音量が明確に下がっていく現象が確認された(同じマイクデバイス
  // への同時アクセスが2本になることによる、OS/ドライバーレベルでの
  // 競合・自動減衰が疑われる)。LiveKitの公開中トラックを共有する
  // (ネイティブなマイクキャプチャは1本のまま、Web Audio的にソフト
  // ウェア上でタップするだけ)方式に戻した。AudioContextのサンプル
  // レートを16kHzに強制していた点(これも通話側との競合要因だった)は
  // 修正済みのまま維持している。
  const sherpaMicStreamRef = useRef<MediaStream | null>(null);
  // 2026-10報告: マイク分離(独立getUserMedia化)でも通話音声の途切れが
  // 直らなかったため、「文字起こしは10秒程度遅れてもよいので通話音声を
  // 優先してほしい」との要望を受け、音声を細かく即時Workerへ送るのでは
  // なく、約10秒分まとめてから送る方式に変更する。これにより、重い
  // VAD・認識処理(Worker内のWASMスレッドプール)が継続的に動き続ける
  // のではなく10秒ごとの短いバーストで済むようになり、CPU競合による
  // 音声劣化を緩和できる可能性がある。録画停止時はこの関数を呼んで
  // 即座に溜まっている分を送り、録画停止の猶予期間内に処理が終わる
  // ようにする。
  const sherpaFlushPendingRef = useRef<((isFinal?: boolean) => void) | null>(
    null,
  );
  const sherpaAudioContextRef = useRef<AudioContext | null>(null);
  // 2026-10報告(「普通に話すと文字起こしが結構飛んでいる」)対応: 旧実装
  // のScriptProcessorNodeはメインスレッド上で動くため、VAD+decode()で
  // メインスレッドが塞がっている間はマイク音声フレームの取り込み自体が
  // 丸ごと欠落していた。AudioWorkletNodeは専用のオーディオレンダリング
  // スレッド上で動くため、メインスレッドがどれだけ塞がっていても取り込み
  // 自体は欠落しない(postMessageでメインスレッドへ渡す分の処理が遅れる
  // だけで、データそのものは失われない)。
  const sherpaWorkletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sherpaSourceNodeRef =
    useRef<MediaStreamAudioSourceNode | null>(null);
  // 2026-10報告: ノイズ抑制フィルター(lib/audio/noiseFilterProcessor.ts)
  // はマイクONのたびにトラックを破棄・再生成する。そのタイミングで既に
  // タップしていたMediaStreamTrackが無効になり、以降の音声取り込みが
  // 無音のまま固まる不具合があったため、LiveKitのTrackオブジェクトの
  // trackProcessorUpdateイベントを監視し、トラックが入れ替わったら
  // タップし直す。後片付け用にlistener解除関数を保持する。
  const sherpaTrackListenerCleanupRef = useRef<(() => void) | null>(null);
  const sherpaRunningRef = useRef(false);
  // 内容ベースの重複排除(保険)。VADで発言ごとに自然に区切られるため
  // Web Speech API版にあったresultIndexの重複対策は不要になったが、
  // 何らかの理由で同一区間が2回処理された場合に備えて残す。
  const lastEmittedTextRef = useRef<{ text: string; at: number } | null>(
    null,
  );
  // 音声通話の「今日の残り利用可能時間(秒)」。画面共有・ビデオ通話と全く
  // 同じ考え方(null = 未取得中 or プランが無制限)。daily_usageテーブルの
  // kind='voice_call'を使う。
  const [voiceCallRemainingSeconds, setVoiceCallRemainingSeconds] =
    useState<number | null>(null);
  const voiceCallRemainingRef = useRef<number | null>(null);
  useEffect(() => {
    voiceCallRemainingRef.current = voiceCallRemainingSeconds;
  }, [voiceCallRemainingSeconds]);
  const [remoteStreams, setRemoteStreams] = useState<
    Record<string, MediaStream>
  >({});
  const [screenSharing, setScreenSharing] = useState(false);
  const screenSharingRef = useRef(false);
  useEffect(() => {
    screenSharingRef.current = screenSharing;
  }, [screenSharing]);
  // 「会議画面」モーダルの開閉。自分のブラウザだけのローカル状態で、
  // 他の参加者とは同期しない(開いていない人は今まで通りの表示のまま)。
  const [meetingViewOpen, setMeetingViewOpen] = useState(false);
  // 会議画面モーダル内、画面共有エリアだけの拡大縮小(自分のブラウザだけの
  // ローカル表示倍率)。共有者が変わった時・モーダルの開閉時にリセットする。
  const [screenAreaZoom, setScreenAreaZoom] = useState(1);
  // 画面共有の全画面表示(expandedMedia)専用の拡大縮小。プレビュー枠から
  // 開いても会議画面から開いても使えるようにする(expandedMediaを開く
  // 箇所すべてで1にリセットする)。
  const [fullscreenZoom, setFullscreenZoom] = useState(1);
  // 会議画面モーダルの均等グリッド(画面共有が無い時)の実測サイズ。
  // 4:3を保ったまま、人数に応じた列・行数でモーダルの枠にちょうど収まる
  // タイルサイズを計算するために、ResizeObserverで実際の描画領域を測る。
  // グリッドは画面共有の開始/終了・モーダルの開閉のたびにマウント/
  // アンマウントされるため、useEffect+useRefではなくコールバックref
  // (DOMへの実際のアタッチ/デタッチのたびに呼ばれる)でObserverの
  // 生成・破棄を行う。
  const [meetingGridContainerSize, setMeetingGridContainerSize] = useState({
    width: 0,
    height: 0,
  });
  const meetingGridObserverRef = useRef<ResizeObserver | null>(null);
  const meetingGridCallbackRef = useCallback((el: HTMLDivElement | null) => {
    if (meetingGridObserverRef.current) {
      meetingGridObserverRef.current.disconnect();
      meetingGridObserverRef.current = null;
    }
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setMeetingGridContainerSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(el);
    meetingGridObserverRef.current = observer;
  }, []);
  // 画面共有の排他制御(同じ会議室内では同時に1人まで)用。zoneIdが
  // 一致する主張同士でのみ、後から開始した人を勝者とする(開始時刻
  // claimedAtを比較)。詳細はstartScreenShare/screen-share-claim
  // ハンドラ参照。
  const activeScreenShareClaimRef = useRef<{
    peerId: string;
    claimedAt: number;
    zoneId: string;
  } | null>(null);
  // スマホの画面オフ中、相手のマイク・カメラ・画面共有を受信(購読)しない
  // ようにするためのフラグ(2026-09報告: 画面オフでも近くの人の音声が
  // スマホから鳴り続けていたため)。送信側の強制ミュートとは別に、
  // 受信側の購読も止める必要がある。
  const [receptionSuspended, setReceptionSuspended] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  // 画面共有の「今日の残り利用可能時間(秒)」。nullは「未取得(初回ロード中)」
  // または「プランが無制限」のどちらか(どちらの場合も制限しない、という
  // 挙動は同じなので区別する必要がない)。プランの1日あたり上限
  // (screenShareDailyMinutes)からDB上の本日使用済み秒数(daily_usage、
  // kind='screen_share')を引いて算出する。
  const [screenShareRemainingSeconds, setScreenShareRemainingSeconds] =
    useState<number | null>(null);
  const screenShareRemainingRef = useRef<number | null>(null);
  useEffect(() => {
    screenShareRemainingRef.current = screenShareRemainingSeconds;
  }, [screenShareRemainingSeconds]);
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<
    Record<string, MediaStream>
  >({});
  // 画面共有は「同時に何人でも共有できるが、視聴者は1人だけ選んで見る」
  // モデルのため、通常のAudio/CameraのようにeligiblePeerIdsだけを見て
  // 自動購読はしない。選んだ相手のpublicationだけをsetSubscribed(true)する。
  const [selectedScreenSharerId, setSelectedScreenSharerId] = useState<
    string | null
  >(null);
  const selectedScreenSharerIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedScreenSharerIdRef.current = selectedScreenSharerId;
  }, [selectedScreenSharerId]);
  // 参加者ごとの画面共有publication(未選択の相手も含め、購読切り替えの
  // ためにsetSubscribed()を呼べるよう保持しておく)。
  const screenSharePublicationsRef = useRef<
    Record<string, RemoteTrackPublication>
  >({});
  // D-1の「購読直後に一度だけキーフレーム再要求のトグルを行う」処理を、
  // 同じtrackSidに対して二重に予約しないようにするための記録
  // (trackSid単位。キーとして使うのは、共有を一度止めて再開すると新しい
  // trackSidになるため「本当に新しい配信」だけを対象にできるため)。
  const kickedScreenShareTrackSidsRef = useRef<Set<string>>(new Set());
  // 共有開始時点の最初の1フレームを静止画にしたプレビュー(dataURL)。
  // 選択して視聴を始めるまではこちらを表示し、選択後はライブ映像に切り替える。
  const [screenPreviewImages, setScreenPreviewImages] = useState<
    Record<string, string>
  >({});
  const [inCall, setInCall] = useState(false);
  const inCallRef = useRef(false);
  useEffect(() => {
    inCallRef.current = inCall;
  }, [inCall]);
  const [callError, setCallError] = useState<string | null>(null);
  // ビデオ通話の「今日の残り利用可能時間(秒)」。画面共有と全く同じ考え方
  // (null = 未取得中 or プランが無制限)。daily_usageテーブルのkind='video_call'を使う。
  const [videoCallRemainingSeconds, setVideoCallRemainingSeconds] =
    useState<number | null>(null);
  const videoCallRemainingRef = useRef<number | null>(null);
  useEffect(() => {
    videoCallRemainingRef.current = videoCallRemainingSeconds;
  }, [videoCallRemainingSeconds]);
  const [remoteCallStreams, setRemoteCallStreams] = useState<
    Record<string, MediaStream>
  >({});
  const [expandedMedia, setExpandedMedia] = useState<{
    peerId: string;
    kind: "screen" | "camera";
    // 会議画面モーダル内の「全画面」ボタンから開いた場合はtrue。閉じた際に
    // 視聴購読(selectedScreenSharerId)を解除するかどうかの分岐に使う
    // (会議画面モーダルに戻る場合は購読を維持したままにする)。
    fromMeetingView?: boolean;
  } | null>(null);
  // ---- チャット(参加者ごとの1対1DM。全プラン共通の標準機能) ----
  type DmMessage = {
    id: string;
    senderUserId: string;
    isSelf: boolean;
    message: string;
    createdAt: string;
    editedAt: string | null;
    deletedAt: string | null;
    imagePath: string | null;
    thumbnailPath: string | null;
    reactions: ChatReaction[];
  };
  // 会話相手(認証済みユーザーの安定ID)ごとのスレッド。
  const [dmThreads, setDmThreads] = useState<Record<string, DmMessage[]>>({});
  // 現在サイドバーで開いているスレッドの相手。nullなら未選択。
  const [selectedPeerUserId, setSelectedPeerUserId] = useState<string | null>(
    null,
  );
  const selectedPeerUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedPeerUserIdRef.current = selectedPeerUserId;
  }, [selectedPeerUserId]);
  // 「チャット」タブ上部に出す、やり取りした相手ごとの最新メッセージ一覧
  // (LINEのトーク一覧のようなもの)。list_chat_threads RPCでサーバー側に
  // 集計させる(未読数はログインをまたいでも保持するため、chat_read_state
  // テーブルの既読位置と突き合わせてサーバー側で計算している)。
  type ChatThreadSummary = {
    threadId: string; // 1対1: 相手のuserId、グループ: グループID
    isGroup: boolean;
    threadName: string;
    lastMessage: string;
    lastMessageAt: string;
    unreadCount: number;
  };
  const [chatThreads, setChatThreads] = useState<ChatThreadSummary[]>([]);
  // 自分が所属しているグループIDの集合。ルームchannelのbroadcastは
  // グループメンバー以外にも届いてしまう(broadcast自体はRLSの対象外の
  // ため)ため、受信側でメンバーかどうかをこれで判定して弾く。
  // chatThreads取得のたびに更新し、グループ作成直後は楽観的に追加する。
  const myGroupIdsRef = useRef<Set<string>>(new Set());
  const [chatThreadsLoading, setChatThreadsLoading] = useState(false);
  const [chatThreadsError, setChatThreadsError] = useState<string | null>(
    null,
  );
  // 新着DM/グループメッセージを受信するたびに+1し、チャット一覧の
  // 再取得トリガーにする。
  const [chatThreadsRefreshTrigger, setChatThreadsRefreshTrigger] = useState(0);

  // ---- 通知(グループチャット・DMの@メンション) ----
  // groupId/recipientUserIdはchat_mentionsと同じくどちらか一方だけが
  // 埋まる(2026-09-29、DM対応で追加)。DM通知はrecipientUserId(=自分)
  // 自体はジャンプ先の判定には使わず、相手(mentionerUserId)のスレッドへ
  // 遷移する。
  type MentionNotification = {
    id: string;
    messageId: string;
    groupId: string | null;
    groupName: string;
    mentionerUserId: string;
    mentionerName: string;
    isEveryone: boolean;
    createdAt: string;
    readAt: string | null;
    messageCreatedAt: string;
    messagePreview: string;
  };
  const [mentions, setMentions] = useState<MentionNotification[]>([]);
  const [mentionsLoading, setMentionsLoading] = useState(false);
  const [mentionsError, setMentionsError] = useState<string | null>(null);
  const [mentionsRefreshTrigger, setMentionsRefreshTrigger] = useState(0);
  // 開いたら該当メッセージまでスクロールしたい対象(通知一覧からの
  // ジャンプ用)。messageCreatedAtは、対象メッセージが「直近50件」に
  // 含まれない古いものだった場合に、その時刻を基準にした取得(前後を
  // まとめて取る)を行うために使う。グループスレッドの読み込み側で
  // このrefを見て処理し、使い終わったらnullに戻す。
  const pendingMentionScrollTargetRef = useRef<{
    messageId: string;
    createdAt: string;
  } | null>(null);

  // ---- グループチャット ----
  type GroupMessage = {
    id: string;
    senderUserId: string;
    senderName: string;
    isSelf: boolean;
    message: string;
    createdAt: string;
    deletedAt: string | null;
    // 退出通知(「○○が退出しました」)かどうか。trueの場合、通常の吹き
    // 出しではなく枠なし・赤文字で表示する。
    isSystem: boolean;
    imagePath: string | null;
    thumbnailPath: string | null;
    reactions: ChatReaction[];
  };
  // 現在サイドバーで開いているグループスレッド。1対1(selectedPeerUserId)
  // とは排他的(どちらか一方だけがnullでない)。
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const selectedGroupIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedGroupIdRef.current = selectedGroupId;
  }, [selectedGroupId]);

  // 「チャット」タブから他のタブ(参加者/通知/設定)へ移動したら、開いていた
  // スレッドは閉じる。dm/group-dmのbroadcast受信ハンドラは
  // 「selectedPeerUserId(またはselectedGroupId)と一致する相手からの新着は
  // 今まさに見ているので未読扱いにしない」という判定をしており、タブを
  // 切り替えても選択状態が残ったままだと、実際には見えていないスレッドの
  // 新着まで既読扱いになり未読バッジに反映されない不具合があった
  // (2026-09-02報告)。
  useEffect(() => {
    if (sidebarTab !== "chat") {
      setSelectedPeerUserId(null);
      setSelectedGroupId(null);
    }
  }, [sidebarTab]);
  const [groupThreads, setGroupThreads] = useState<
    Record<string, GroupMessage[]>
  >({});
  const [groupInput, setGroupInput] = useState("");
  const groupInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [groupSending, setGroupSending] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  // @メンション機能用。開いているグループスレッドのメンバー表示名一覧
  // (ポップアップ候補・送信済みメッセージのハイライト両方に使う)。
  type GroupMember = { userId: string; displayName: string };
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  // 送信済みメッセージの送信者名表示用。chat_messages.sender_nameは送信時点の
  // 表示名のスナップショットのため、後から表示名を変更しても過去メッセージ
  // の表示は古いままだった(2026-09報告)。groupMembersはグループを開く
  // たびにDBから最新の表示名を取得し直しているため、これで解決できる
  // 相手(=現メンバー)についてはこちらを優先し、既にグループを抜けた等で
  // 一覧に無い場合のみsender_nameのスナップショットにフォールバックする。
  const groupMemberNameById = useMemo(
    () => new Map(groupMembers.map((m) => [m.userId, m.displayName])),
    [groupMembers],
  );
  // 入力中に「@」を打った(かつ直後に空白を含まない)時だけセットする、
  // 候補ポップアップの状態。startは対象の「@」がgroupInput内で始まる
  // 位置(候補選択時、ここから選択範囲までを「@表示名 」で置き換える)。
  const [groupMentionQuery, setGroupMentionQuery] = useState<{
    start: number;
    query: string;
  } | null>(null);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [createGroupSelectedIds, setCreateGroupSelectedIds] = useState<
    Set<string>
  >(new Set());
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(
    null,
  );
  // グループ一覧の右クリックメニュー(グループ名変更/削除)。
  const [groupContextMenu, setGroupContextMenu] = useState<{
    groupId: string;
    x: number;
    y: number;
  } | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupInput, setRenameGroupInput] = useState("");
  const [renamingGroupSaving, setRenamingGroupSaving] = useState(false);
  const [renameGroupError, setRenameGroupError] = useState<string | null>(
    null,
  );
  const [leavingGroupId, setLeavingGroupId] = useState<string | null>(null);
  const [leavingGroupBusy, setLeavingGroupBusy] = useState(false);
  const [leaveGroupError, setLeaveGroupError] = useState<string | null>(
    null,
  );
  const [dmInput, setDmInput] = useState("");
  const dmInputRef = useRef<HTMLTextAreaElement | null>(null);
  // グループチャットと同じ「@」候補ポップアップをDMにも表示するための状態
  // (2026-09追加)。DMは相手が1人だけなので機能的な意味は無く、見た目・
  // 操作感をグループチャットと揃えるためだけのUI。groupMentionQueryと
  // 同じ形(start=対象の「@」がdmInput内で始まる位置、query=絞り込み文字列)。
  const [dmMentionQuery, setDmMentionQuery] = useState<{
    start: number;
    query: string;
  } | null>(null);
  const [dmSending, setDmSending] = useState(false);
  const [dmError, setDmError] = useState<string | null>(null);
  const [dmImageUploading, setDmImageUploading] = useState(false);
  // 送信中の画像アップロード進捗。複数枚をまとめて送る場合、何枚目を
  // 処理中か(index/total)と、そのアップロードの進捗%を持つ。
  // phase: "uploading"はxhr.upload.onprogressによる実際のバイト進捗、
  // "compressing"はサーバー側の圧縮APIレスポンス待ち(進捗は取得できない
  // ため見た目上のインジケーターのみ)。
  const [dmUploadProgress, setDmUploadProgress] = useState<{
    index: number;
    total: number;
    percent: number;
    phase: "uploading" | "compressing";
  } | null>(null);
  // "compressing"フェーズ中、実際の進捗が取得できないため見た目だけ
  // 少しずつ進める疑似プログレスのタイマー。サーバーからの応答(成功・
  // 失敗問わず)が来たら必ず止める。画面を閉じた(unmount)時にも
  // 止められるようrefで持つ。
  const dmCompressTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const dmImageInputRef = useRef<HTMLInputElement | null>(null);
  // メッセージごとの署名付き画像URL(取得済み分のキャッシュ)。有効期限
  // (5分)が近いことは気にせず、スレッドを開き直した際に再取得する簡易実装。
  const [dmImageUrls, setDmImageUrls] = useState<Record<string, string>>({});
  // 署名付きURLの取得(fetch自体)、または実際の画像読み込み(<img>の
  // onerror)のどちらかに失敗したメッセージID。取得失敗を無限リトライ
  // させないためのマーカーであり、かつ「読み込めませんでした・タップで
  // 再試行」というUIを出す判定にも使う。
  const [dmImageLoadFailed, setDmImageLoadFailed] = useState<
    Record<string, true>
  >({});
  // 署名付きURLは取得済みだが、<img>自体の実読み込み(ブラウザの
  // 実際のGET)がまだ完了していないメッセージIDを判定するための状態。
  // これが無いと、URL取得が終わった時点でスケルトン(min-h-16/
  // animate-pulse)が消えてしまい、loading="lazy"で画像の実読み込みが
  // 画面内に入るまで遅延される間、表示サイズが確保されずガタつく
  // (スケルトン→高さ0→実サイズ、という2段階のレイアウトシフトが起こる)。
  const [dmImageLoaded, setDmImageLoaded] = useState<Record<string, true>>(
    {},
  );
  // 送信前の添付画像(選択/ドロップ/貼り付け直後〜送信操作までの一時状態)。
  // 複数枚を溜められるよう配列で持つ。実際のアップロード・圧縮は
  // 送信操作のタイミングまで行わない。
  type DmPendingImage = {
    id: string;
    file: File;
    previewUrl: string;
    width?: number;
    height?: number;
  };
  const [dmPendingImages, setDmPendingImages] = useState<DmPendingImage[]>([]);
  const [dmDragActive, setDmDragActive] = useState(false);
  // グループチャットの画像添付(DMと同じ考え方の一時添付状態)。署名付き
  // URLのキャッシュ(dmImageUrls/dmImageLoadFailed)・拡大プレビュー
  // (dmLightbox)はメッセージID単位のキーで、DM/グループどちらの画像でも
  // 共用できるためグループ専用には分けていない。
  const [groupPendingImages, setGroupPendingImages] = useState<
    DmPendingImage[]
  >([]);
  const [groupImageUploading, setGroupImageUploading] = useState(false);
  const [groupUploadProgress, setGroupUploadProgress] = useState<{
    index: number;
    total: number;
    percent: number;
    phase: "uploading" | "compressing";
  } | null>(null);
  // dmCompressTimerRefと同じ役割(グループチャット用)。
  const groupCompressTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  // 画面を閉じた(unmount)時に、疑似プログレスのタイマーが回ったままに
  // ならないようにする。
  useEffect(() => {
    return () => {
      if (dmCompressTimerRef.current) clearInterval(dmCompressTimerRef.current);
      if (groupCompressTimerRef.current)
        clearInterval(groupCompressTimerRef.current);
    };
  }, []);
  const groupImageInputRef = useRef<HTMLInputElement | null>(null);
  const [groupDragActive, setGroupDragActive] = useState(false);
  // 画像の拡大プレビュー(送受信済み画像/送信前プレビューの両方で使う)。
  // messageIdがnullの場合は送信前プレビュー(保存ボタンは出さない)。
  const [dmLightbox, setDmLightbox] = useState<{
    messageId: string | null;
    url: string;
    // サムネイルURLを仮表示しつつ、元画像(フル解像度)を裏で取得中かどうか。
    // messageIdがnull(送信前プレビュー)の場合は常にfalse。
    loadingFull: boolean;
  } | null>(null);
  const [dmLightboxDownloading, setDmLightboxDownloading] = useState(false);
  // 編集中のメッセージID。設定されている間、入力欄は送信ではなく更新用に
  // 動作する(dmInputにそのメッセージの文面を読み込んで使う)。
  const [dmEditingMessageId, setDmEditingMessageId] = useState<string | null>(
    null,
  );
  // メッセージ一覧のスクロール制御用。dmForceScrollRefがtrueの間に
  // dmThreads(選択中の相手分)が更新されたら、次の描画後に一番下へ
  // スクロールする(自分の送信時・スレッドを開いた時・最下部付近での
  // 新着時)。falseのまま更新された場合は、最下部から離れて過去の
  // メッセージを見ている間の新着なので、自動スクロールせず矢印ボタンを出す。
  const dmScrollRef = useRef<HTMLDivElement | null>(null);
  const dmForceScrollRef = useRef(false);
  const [showDmScrollButton, setShowDmScrollButton] = useState(false);
  // グループチャットは1対1よりシンプルな仕様(画像添付・編集・削除・
  // コピーメニュー無し)のため、スクロール制御も単純に「更新のたびに
  // 一番下へ」だけにする。
  const groupScrollRef = useRef<HTMLDivElement | null>(null);
  // DMのdmForceScrollRefと同じ考え方(スレッドを開いた直後・自分の送信・
  // 最下部付近での新着はtrueにして一番下へスクロールし、それ以外(過去ログを
  // 見ている間の新着、通知からのメンションジャンプ)はfalseのままにして
  // 現在のスクロール位置を保つ)。以前はgroupThreadsが更新されるたびに
  // 無条件で一番下へスクロールしていたため、通知からメンションへジャンプ
  // した直後に(スパム送信等で)新着が来ると、無条件スクロールに位置を
  // 上書きされて最新メッセージへ戻ってしまう不具合があった(2026-09-02報告)。
  const groupForceScrollRef = useRef(false);

  // ---- チャット:メッセージのコピー(右クリック/長押しメニュー) ----
  // 各メッセージ本文<p>へのref(Range操作でメッセージ全文選択・選択中の
  // 相手の要素特定・メニュー位置算出(親の吹き出し枠のrect)に使う)。
  const dmBubbleRefs = useRef<Record<string, HTMLParagraphElement | null>>(
    {},
  );
  // 右クリック(PC)/長押し(スマホ)で開くメニュー。sourceが"mouse"か
  // "touch"かで表示項目が変わる(PC:未選択なら「コピー」のみ・選択済みなら
  // 「選択範囲をコピー」のみ。スマホ:長押し時点では事前選択という概念が
  // 無いため常に「コピー」「部分コピー」の2択のまま)。位置は常に対象
  // メッセージの吹き出し枠の右上に統一する(座標では管理しない)。
  const [dmContextMenu, setDmContextMenu] = useState<{
    message: DmMessage;
    selectedText: string;
    source: "mouse" | "touch";
  } | null>(null);
  // 「部分コピー」を選んだ場合に入る、範囲調整モード。対象メッセージ全文を
  // 初期選択した状態にし、ユーザーがブラウザ標準の選択ハンドルでドラッグして
  // 範囲を1文字単位で調整できるようにする(独自の選択ハンドルは描画しない。
  // ブラウザ/OSネイティブの選択操作に乗せることで端末差異を吸収する)。
  // このモードに入っている間だけ、対象メッセージに`dm-select-active`
  // クラスを付与してテキスト選択を許可する(スマホの通常の長押しでは
  // ネイティブ選択が発動しないよう、`.dm-selectable`自体は引き続き
  // PC限定のままにするため)。
  const [dmSelectionModeMessageId, setDmSelectionModeMessageId] = useState<
    string | null
  >(null);
  // スマホの長押し検出用(contextmenuイベントが発火しないiOS Safari向け)。
  const dmLongPressTimerRef = useRef<number | null>(null);
  const dmLongPressStartRef = useRef<{ x: number; y: number } | null>(null);
  // 絵文字リアクション:PCでホバー中のメッセージ(そのメッセージの上に
  // 絵文字バーを一時表示する)。DMメッセージはdmContextMenu(コピー/編集/
  // 削除メニュー)と別軸のUIなので専用stateにする。
  const [dmHoverMessageId, setDmHoverMessageId] = useState<string | null>(
    null,
  );
  const [groupHoverMessageId, setGroupHoverMessageId] = useState<
    string | null
  >(null);
  // 通知一覧からジャンプしてきた際、対象メッセージを一時的に強調表示する
  // ためのID(数秒後に自動で消える)。
  const [highlightedGroupMessageId, setHighlightedGroupMessageId] = useState<
    string | null
  >(null);
  // DM版(2026-09-29追加、DMメンション通知対応)。highlightedGroupMessageId
  // と全く同じ考え方。
  const [highlightedDmMessageId, setHighlightedDmMessageId] = useState<
    string | null
  >(null);
  // ホバーで出した絵文字バーへ、吹き出しとの間の隙間を挟んでマウスを
  // 移動する間に一瞬mouseleaveが発火して消えてしまう問題への対策。
  // leave即座に閉じず、一定時間後に閉じる予約をし、その間にバー側へ
  // マウスが入ってenterが再発火すれば予約をキャンセルする(DM/グループ
  // それぞれ独立したタイマーを持つ)。
  const dmHoverCloseTimerRef = useRef<number | null>(null);
  const groupHoverCloseTimerRef = useRef<number | null>(null);
  // グループメッセージの吹き出しdivへのref(絵文字バー/長押しメニューの
  // 位置算出に使う。DMのdmBubbleRefsと同じ考え方だが、グループメッセージ
  // には元々コピー機能が無いためref自体も無かった)。
  const groupBubbleRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // グループメッセージの長押しで開く、絵文字リアクション専用メニュー。
  // DMと違いグループメッセージには元々コピー/編集/削除メニューが無いため、
  // dmContextMenuとは別の、リアクションだけのシンプルなメニューにする。
  const [groupMessageContextMenu, setGroupMessageContextMenu] = useState<{
    message: GroupMessage;
  } | null>(null);
  const groupMessageLongPressTimerRef = useRef<number | null>(null);
  const groupMessageLongPressStartRef = useRef<{
    x: number;
    y: number;
  } | null>(null);

  const openDmHover = useCallback((messageId: string) => {
    // スマホ等のタッチ端末では、タップがmouseenterとして疑似発火する
    // ことがあり、意図せずPC向けのホバーバーが出てしまっていた
    // (2026-09-02報告)。実際にマウスでホバーできる端末(hover:hover
    // かつポインタがマウス相当の精度)でのみ開く。
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      return;
    }
    if (dmHoverCloseTimerRef.current !== null) {
      window.clearTimeout(dmHoverCloseTimerRef.current);
      dmHoverCloseTimerRef.current = null;
    }
    setDmHoverMessageId(messageId);
  }, []);

  const scheduleDmHoverClose = useCallback((messageId: string) => {
    if (dmHoverCloseTimerRef.current !== null) {
      window.clearTimeout(dmHoverCloseTimerRef.current);
    }
    dmHoverCloseTimerRef.current = window.setTimeout(() => {
      dmHoverCloseTimerRef.current = null;
      setDmHoverMessageId((cur) => (cur === messageId ? null : cur));
    }, 250);
  }, []);

  const openGroupHover = useCallback((messageId: string) => {
    // 理由はopenDmHover参照。
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      return;
    }
    if (groupHoverCloseTimerRef.current !== null) {
      window.clearTimeout(groupHoverCloseTimerRef.current);
      groupHoverCloseTimerRef.current = null;
    }
    setGroupHoverMessageId(messageId);
  }, []);

  const scheduleGroupHoverClose = useCallback((messageId: string) => {
    if (groupHoverCloseTimerRef.current !== null) {
      window.clearTimeout(groupHoverCloseTimerRef.current);
    }
    groupHoverCloseTimerRef.current = window.setTimeout(() => {
      groupHoverCloseTimerRef.current = null;
      setGroupHoverMessageId((cur) => (cur === messageId ? null : cur));
    }, 250);
  }, []);

  // グループ一覧の項目(名前変更/退出メニュー)向けの長押し検出用。
  // DMメッセージの長押しコピー機能とは無関係の、単純な「メニューを開く」
  // だけの用途のため、部分コピー等の複雑な状態は持たない。
  const groupLongPressTimerRef = useRef<number | null>(null);
  const groupLongPressStartRef = useRef<{ x: number; y: number } | null>(
    null,
  );
  // 長押しでメニューを開いた直後、指を離した際にボタンのonClick(スレッド
  // を開く操作)まで発火してしまうのを防ぐためのフラグ。
  const groupLongPressFiredRef = useRef(false);
  // 相手ごとの未読件数。参加者一覧の該当行にLINE風のバッジで表示し、
  // そのスレッドを開いたタイミングで0に戻す。
  const [unreadFromPeers, setUnreadFromPeers] = useState<
    Record<string, number>
  >({});
  // 管理者がプランを切り替えた際、このルームの全員を強制退出させるための
  // 通知("force-leave" broadcast)を受け取ったときに表示するメッセージ。
  // maxPeoplePerRoom等はサーバーから渡されたpropsのままなので、単純な
  // state resetでは新プランの制限に切り替わらない。そのため
  // window.location.reload()で全propsを取得し直す。
  const [forceLeaveMessage, setForceLeaveMessage] = useState<string | null>(
    null,
  );
  // IndigoPro位置情報WSサーバーとの接続が自動再接続しない形で終了した際の
  // 通知(2026-11追加、POSITION_TRANSPORT==="indigo"の場合のみ使う)。
  // forceLeaveMessageと違い、位置情報の同期が止まるだけでチャット・通話等
  // (Supabase経由)は引き続き使えるため、自動リロードはせず手動での
  // 再読み込みを促すだけに留める。
  const [indigoTerminalMessage, setIndigoTerminalMessage] = useState<
    string | null
  >(null);
  const [backgroundImageUrl, setBackgroundImageUrl] = useState(
    "/map-background.webp",
  );
  const [obstacles, setObstacles] = useState<Obstacle[]>(DEFAULT_OBSTACLES);
  const [meetingZones, setMeetingZones] = useState<MeetingZone[]>(
    DEFAULT_MEETING_ZONES,
  );
  // 入室直後、実際のテンプレート(背景画像・障害物・ミーティングエリア)を
  // DBから取り直す間、上のDEFAULT_OBSTACLES/DEFAULT_MEETING_ZONES(汎用の
  // ダミーレイアウト)がそのまま一瞬表示されてしまう不具合があった
  // (2026-09報告)。取得が終わるまでマップ本体を表示せず、代わりに
  // 「読み込み中」を出すためのフラグ。
  const [templateLoaded, setTemplateLoaded] = useState(false);

  const obstaclesRef = useRef<Obstacle[]>(DEFAULT_OBSTACLES);
  const meetingZonesRef = useRef<MeetingZone[]>(DEFAULT_MEETING_ZONES);
  const [warpPoints, setWarpPoints] = useState<WarpPoint[]>([]);
  const warpPointsRef = useRef<WarpPoint[]>([]);
  // 装飾オブジェクト(2026-09追加)。壁と違い当たり判定を持たないため、
  // 移動ループ(rAF)から同期的に読む必要がなく、refでの同期は不要
  // (通常のReact stateのみで十分)。
  const [placedObjects, setPlacedObjects] = useState<PlacedObject[]>([]);
  // ロゴ区画(2026-11追加)。placedObjectsと同じく当たり判定を持たず、
  // rAFからの同期読み取りも不要なため通常のReact stateのみで持つ。
  // logoZonesは区画の位置・大きさの一覧、defaultLogoImageUrlは全区画が
  // 共通で表示するロゴ画像(未設定なら何も表示しない)。
  const [logoZones, setLogoZones] = useState<LogoZone[]>([]);
  const [defaultLogoImageUrl, setDefaultLogoImageUrl] = useState<
    string | null
  >(null);
  // ②-2(2026-11追加)。会議室内の区画に表示するロゴの優先判定用。
  // roomLogoImageUrlはget_room_logo_info(ルーム単位、rooms.logo_image_url)、
  // roomPlanForLogoはそのアカウントのプラン。standard・proでロゴが設定
  // されていればそれを、それ以外はdefaultLogoImageUrl(テンプレート標準の
  // ロゴ)を表示する(effectiveLogoImageUrl参照)。rpc失敗時もnullのまま
  // 残るため、自動的にテンプレートのロゴにフォールバックする。
  const [roomLogoImageUrl, setRoomLogoImageUrl] = useState<string | null>(
    null,
  );
  const [roomPlanForLogo, setRoomPlanForLogo] = useState<PlanId | null>(null);
  // ワープ直後、瞬間移動先の丸にも重なっているため、そのまま同じフレームで
  // 逆方向へワープし直してしまう(行ったり来たりの無限ループ)のを防ぐため、
  // 「現在重なっている(と扱っている)ワープ地点のID」を記録する。時間経過
  // ではなく、一度丸の外に完全に出る(nullに戻る)までは新規のワープ判定を
  // 行わない(2026-09報告: 時間ベースのクールダウンだと、猶予時間内に
  // 丸から出られなかった場合に当たり判定が無いまま足踏みしてしまっていた)。
  const insideWarpIdRef = useRef<string | null>(null);
  // ワープ演出(一瞬暗転)用。trueの間、画面全体を覆う黒いオーバーレイを
  // 表示する。
  const [warpFading, setWarpFading] = useState(false);

  // マップの広さ(テンプレートごとに変更可能)。デフォルトは従来通りの
  // MAP_WIDTH/MAP_HEIGHTだが、テンプレート側で個別サイズが設定されて
  // いればそちらを使う。
  const [mapSize, setMapSize] = useState({ width: MAP_WIDTH, height: MAP_HEIGHT });
  const mapSizeRef = useRef({ width: MAP_WIDTH, height: MAP_HEIGHT });
  // カメラ境界(2026-10追加)。設定されていれば、カメラ(画面の表示範囲)は
  // 背景画像全体(mapSize)ではなくこの矩形の中だけに追従する(そこから
  // 先はアバターだけが画面内を動く)。未設定(null)なら従来通りmapSizeの
  // 端が実質的な境界になる。衝突判定には使わない(obstaclesRefとは別物)。
  const [cameraBoundary, setCameraBoundary] = useState<Rect | null>(null);
  const cameraBoundaryRef = useRef<Rect | null>(null);
  // 全体表示(2026-12追加)。地図全体を画面に収めて見る機能。trueの間は
  // カメラが自分を追いかけず、fullMapCameraRef/fullMapScaleRef(下記)を使う。
  // stateはボタンの表示切り替え用、rAFループ(effect外)からはrefを読む。
  const [isFullMapView, setIsFullMapView] = useState(false);
  const fullMapViewRef = useRef(false);

  // 音声・映像・画面共有はLiveKit移行(Phase2〜4)でLiveKit経由に切り替えた
  // ため、自前PeerConnectionメッシュ関連の状態はPhase6で全て廃止した。
  const livekitRoomRef = useRef<LiveKitRoom | null>(null);

  // 多重ログイン検知(2026-09追加。手順9)。別のタブ/デバイスで同じ
  // アカウントが後からログインしてきた場合、このタブを強制ログアウト
  // させる(通話・画面共有中でも即座に切断する)。詳細はlib/useSessionGuard.ts参照。
  useSessionGuard(
    () => {
      livekitRoomRef.current?.disconnect();
    },
    "/",
  );
  // room.connect()が完了した瞬間を検知するためのstate(refと違いレンダーを
  // 起こせる)。G-2対応: 購読対象(eligiblePeerIds等)の計算はLiveKitの接続
  // 完了より先に確定していることがあり(Supabase presenceの同期や
  // meetingZonesの取得は別々の非同期処理で、どちらが先に終わるかは
  // 保証されない)、その場合「購読対象を反映するeffect」がLiveKit未接続で
  // 早期returnしたまま、購読対象自体はその後変化しないので二度と
  // 再実行されず、繋がってから購読が一度も反映されないことがあった
  // (全体アナウンスエリアで先に発信していた相手の音声・画面共有が、
  // 後から入室した人にだけ届かない不具合の原因)。接続完了をこのstateの
  // 変化として明示的に検知し、購読反映effectを必ずもう一度実行させる。
  const [livekitConnected, setLivekitConnected] = useState(false);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const lastTrackedZoneId = useRef<string | null>(null);
  // pointZoneId算出のヒステリシス用(2026-11、下のPOINT_ZONE_HYSTERESIS_PX参照)。
  const lastPointZoneIdRef = useRef<string | null>(null);

  // ---- 会議室(conference)ゾーンの入室確認・施錠機能 ----
  // 「いいえ」を選んだ相手は、当たり判定から完全に外れるまで再表示しない
  // ようにするための記録(ゾーンIDの集合)。
  const dismissedConferenceZonesRef = useRef<Set<string>>(new Set());
  // 「入室確認済み(はいを選んだ)」ゾーンIDの集合。当たり判定(矩形の重なり)
  // が完全に外れた時点で退室確定としてここから削除する(詳細は移動ループ内の
  // コメント参照)。
  const insideConferenceZoneIdsRef = useRef<Set<string>>(new Set());
  // ミーティングエリア(kind: meeting)版のinsideConferenceZoneIdsRef。
  // 入室確認・施錠を持たないため用途は所属の安定化のみ(2026-09追加)。
  const insideMeetingZoneIdsRef = useRef<Set<string>>(new Set());
  // 入室確認ポップアップの表示状態。rAFループ(refのみ参照)からも
  // 「既に表示中か」を判定できるよう、state本体とは別にrefでも持つ。
  const [pendingMeetingEntry, setPendingMeetingEntry] = useState<{
    zoneId: string;
  } | null>(null);
  const pendingMeetingEntryRef = useRef<{ zoneId: string } | null>(null);
  useEffect(() => {
    pendingMeetingEntryRef.current = pendingMeetingEntry;
  }, [pendingMeetingEntry]);
  // 施錠者以外が鍵アイコンを押した際のエラーポップアップ(3秒で自動的に消す)
  const [lockPermissionError, setLockPermissionError] = useState<{
    zoneId: string;
  } | null>(null);
  useEffect(() => {
    if (!lockPermissionError) return;
    const timer = setTimeout(() => setLockPermissionError(null), 3000);
    return () => clearTimeout(timer);
  }, [lockPermissionError]);
  // 施錠中の会議室に接触した際、自分の名前の上に出す警告吹き出し
  // (「鍵がかかっています」、3秒で自動的に消える)。既に表示中かどうかは
  // rAFループからも読めるようrefでも持ち、表示中の再接触は無視する
  // (=タイマーは延長しない、実装しやすい方を採用)。
  const [lockedZoneNotice, setLockedZoneNotice] = useState(false);
  const lockedZoneNoticeRef = useRef(false);
  useEffect(() => {
    lockedZoneNoticeRef.current = lockedZoneNotice;
    if (!lockedZoneNotice) return;
    const timer = setTimeout(() => setLockedZoneNotice(false), 3000);
    return () => clearTimeout(timer);
  }, [lockedZoneNotice]);
  // 定期同期(下記)で「前回同期した時の値」を覚えておくための記録。
  // selfState.currentとplayers[自分のID]が同じオブジェクト参照になって
  // いることがあり(入室直後など)、その場合next[self.id]とself自体を
  // 比較しても常に「変化なし」判定になってしまうため、別途この記録と
  // 比較することで参照の別名(エイリアス)状態に左右されないようにする。
  const lastSelfSyncRef = useRef<{
    x: number;
    y: number;
    dir: PlayerState["dir"];
  } | null>(null);
  const wasMovingRef = useRef(false);
  const lastMoveSentAt = useRef(0);
  // ワープ(瞬間移動)直後の次回move送信に teleport:true を付けるためのフラグ
  // (2026-11追加、POSITION_TRANSPORT==="indigo"の場合のみ参照する)。
  // ワープ自体は専用のmove送信を持たず、次にこのrAFループが送信する
  // タイミングで新しい座標が自然に乗るため、「teleportだった」という
  // 事実だけをここに記録しておき、実際に送信する時に消費する。
  const justTeleportedRef = useRef(false);
  // indigoモードのmove送信で、直近に送った時点のdirを記録する(2026-11
  // 追加、POSITION_TRANSPORT==="indigo"の場合のみ参照する)。向きが変わった
  // 瞬間に定期送信を待たず即座に送るための比較用(下のlastSyncedDirRefは
  // 自分のローカル表示state用の別物で、ネットワーク送信のタイミングには
  // 使っていないため、送信専用にこちらを新設する)。
  const lastIndigoSentDirRef = useRef<PlayerState["dir"] | null>(null);
  // 向き(dir)が変わった瞬間だけ即座にplayers stateへ反映するための記録。
  // 位置の同期は0.2秒おきのままで十分だが、向き(スプライト画像)の切り替えは
  // それだと最大0.2秒の遅延に感じられてしまうため、変化した瞬間だけここで
  // 個別に同期する(移動中ずっと発火するわけではなく、向きが変わった時だけ)。
  const lastSyncedDirRef = useRef<PlayerState["dir"] | null>(null);

  const selfId = useRef<string>(randomId());
  const selfState = useRef<PlayerState | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);

  // 管理画面モーダル化 M-1(2026-11)。会議室画面の「在室者」モーダル
  // (閲覧専用、isAccountAdminのみ)。AvatarSpace.tsxが既に保持している
  // presence(players)をそのまま使い、モーダル専用の新しい購読は作らない
  // (購読を二重化すると、モーダルを閉じた際の後片付けで会議室側の
  // 購読まで巻き込んで壊すおそれがあるため)。
  const [showAdminOccupantsModal, setShowAdminOccupantsModal] =
    useState(false);
  // M-3(2026-11)。在室者モーダルとは独立したstate・ボタン(選択肢A)。
  const [showAdminInviteRoomModal, setShowAdminInviteRoomModal] =
    useState(false);
  // M-4(2026-11)。請求モーダル用、他のモーダルとは独立したstate。
  const [showAdminBillingModal, setShowAdminBillingModal] = useState(false);
  // M-5(2026-11)。お知らせモーダル用、他のモーダルとは独立したstate。
  const [showAdminAnnouncementsModal, setShowAdminAnnouncementsModal] =
    useState(false);
  // 別掲の案(2026-11、採用)。設定パネルのボタン・左上タブの未読印用。
  const [hasUnreadAnnouncements, setHasUnreadAnnouncements] = useState(false);
  // 入室した時に1回だけ未読の有無を取得する(isAccountAdminの場合のみ。
  // お知らせ機能自体がアカウント単位のため、ルームのjoined/leave以外の
  // 依存は不要)。
  useEffect(() => {
    if (!joined || !isAccountAdmin) return;
    let cancelled = false;
    getHasUnreadAnnouncements(locale).then((result) => {
      if (!cancelled && result.ok) setHasUnreadAnnouncements(result.hasUnread);
    });
    return () => {
      cancelled = true;
    };
  }, [joined, isAccountAdmin, locale]);
  // showAdminOccupantsModalがfalseの間はplayersの中身に関わらずmapを
  // 作らず前回値(空配列)をそのまま返すため、presence更新のたびに
  // 発生する再描画(players state自体の更新によるAvatarSpace全体の
  // 再描画は、位置同期のため既存の挙動でありこのモーダルとは無関係)に
  // このモーダル用の一覧生成コストが上乗せされるのは、モーダルを開いて
  // いる間だけになる。
  const adminOccupants = useMemo(() => {
    if (!showAdminOccupantsModal) return [];
    return Object.values(players)
      .map((p) => ({
        id: p.id,
        name: p.name,
        userId: p.userId ?? null,
        isSelf: p.id === selfId.current,
        micOn: !!p.micOn,
        inCall: !!p.inCall,
      }))
      .sort((a, b) => {
        if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
        return a.name.localeCompare(b.name, "ja");
      });
  }, [showAdminOccupantsModal, players]);

  // presence(track())送信の一元化(2026-11)。Supabase Realtimeの制限
  // (クライアントあたり30秒間に5回まで、超えるとチャンネルごと強制切断
  // される)に対し、ぴったりの5ではなく4までを自分の上限とする(Tech Lead
  // 指示により余裕を持たせる)。直近の送信時刻をスライディングウィンドウで
  // 保持し、上限に達している間は実送信を遅らせる。track()を直接呼んでいた
  // 箇所(入室時の初回track含む)は全てこの関数経由に統一する(引数は取らず、
  // 送信時点のselfState.currentを常に読む。呼び出し側は事前にselfState.
  // currentを更新してから呼べばよい)。
  const PRESENCE_TRACK_LIMIT = 4;
  const PRESENCE_TRACK_WINDOW_MS = 30_000;
  const presenceTrackTimestampsRef = useRef<number[]>([]);
  const presenceTrackFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  // レート制限超過による切断の直後の再接続時にだけ立てるフラグ(2026-11
  // 追加)。この場合、手元の送信記録は意図的に前の接続から引き継ぐが
  // (ループ防止)、Supabase側の制限は接続単位のため、新しい接続での
  // 最初の1回(=入室登録)だけは記録に関わらず即座に送ってよい。これが
  // 無いと、枠が埋まった状態を引き継いだ直後は入室登録自体が遅延し、
  // 管理画面の在室表示から一時的に消えてしまう。2回目以降は通常通り
  // 記録に従う。
  const forceNextPresenceTrackRef = useRef(false);
  const requestPresenceTrack = useCallback(() => {
    const channel = channelRef.current;
    const self = selfState.current;
    if (!channel || !self) return;
    const now = Date.now();
    const timestamps = presenceTrackTimestampsRef.current.filter(
      (t) => now - t < PRESENCE_TRACK_WINDOW_MS,
    );
    if (forceNextPresenceTrackRef.current) {
      forceNextPresenceTrackRef.current = false;
      // 強制送信分もSupabase側のカウントには実際に乗るため、こちらの
      // 記録にも反映しておく(次回以降の判定を正しく保つため)。
      timestamps.push(now);
      presenceTrackTimestampsRef.current = timestamps;
      channel.track(self);
      return;
    }
    if (timestamps.length < PRESENCE_TRACK_LIMIT) {
      timestamps.push(now);
      presenceTrackTimestampsRef.current = timestamps;
      channel.track(self);
      return;
    }
    presenceTrackTimestampsRef.current = timestamps;
    // 既に保留中のフラッシュがあれば、新たに予約し直さなくても最新の
    // selfState.currentを拾って送られるため何もしない(複数リクエストを
    // 1つに合流させる)。
    if (presenceTrackFlushTimerRef.current) return;
    const oldest = timestamps[0];
    const waitMs = PRESENCE_TRACK_WINDOW_MS - (now - oldest) + 50; // 枠が空くまでの時間+念のための余裕
    presenceTrackFlushTimerRef.current = setTimeout(() => {
      presenceTrackFlushTimerRef.current = null;
      requestPresenceTrack();
    }, waitMs);
  }, []);
  // チャンネルの切断(退室・部屋切替・アンマウント)・再接続のたびに呼ぶ。
  // 保留中のフラッシュタイマーを確実に止めないと、別のチャンネル
  // インスタンス(部屋切替後の新しい接続等)に対して意図せずtrack()が
  // 発火してしまう(2026-11報告のレビューで指摘)。送信回数の記録も
  // チャンネルが変わるたびにリセットし、直前の接続の履歴で新しい接続の
  // 初回track()が遅延しないようにする。
  const resetPresenceTrackLimiter = useCallback(() => {
    if (presenceTrackFlushTimerRef.current) {
      clearTimeout(presenceTrackFlushTimerRef.current);
      presenceTrackFlushTimerRef.current = null;
    }
    presenceTrackTimestampsRef.current = [];
    forceNextPresenceTrackRef.current = false;
  }, []);

  // IndigoPro位置情報WSサーバーへの接続(2026-11追加)。POSITION_TRANSPORT
  // が"indigo"の場合にのみ使う。presence・チャット等は引き続き上の
  // channelRef(Supabase)のまま変わらない(moveのみがこちらに切り替わる)。
  const indigoClientRef = useRef<IndigoPositionClient | null>(null);
  // IndigoPro用トークンの取得(app/api/livekit-token/route.tsと同じ入力・
  // 同じ呼び出しパターン)。useCallbackにせず素朴な関数にしているのは、
  // POSITION_TRANSPORT==="supabase"の既定では一度も呼ばれないため。
  const getIndigoToken = useCallback(async () => {
    const res = await fetch("/api/indigo-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId,
        identity: selfId.current,
      }),
    });
    if (!res.ok) throw new Error("indigo-token取得失敗");
    return (await res.json()) as { token: string; wsUrl: string };
  }, [roomId]);
  // indigoモードのmove送信ペイロードを組み立てる(2026-11追加)。専用の
  // stateイベント(B案)がまだ配線されていない間の暫定措置として、座標・
  // 向き以外のPlayerStateの状態一式も乗せる(Supabase側のmove(payload:
  // self)と同じ考え方)。idは中継時にサーバー側で送信者の検証済み身元に
  // 強制上書きされる(なりすまし対策)ため送らない。screenPreviewDataUrl
  // (画面共有の静止画、base64で大きくなりうる)はmoveには乗せない
  // (presence/専用のscreen-previewイベント経由で既に届くため不要)。
  const buildIndigoMovePayload = useCallback(
    (
      self: PlayerState,
      extra: { t: number; teleport?: boolean },
    ): MovePayload => {
      const { id: _id, screenPreviewDataUrl: _preview, ...rest } = self;
      return { ...rest, ...extra };
    },
    [],
  );
  // 「自分が設定しているステータス」(設定画面で選んだ値)。会議室への
  // 入退室・タブの非表示/復帰による自動ステータス変更(共にapplyAuto
  // PresenceStatus経由)はselfState.current.statusを一時的に書き換える
  // ため、それとは別にユーザー本来の選択を覚えておき、自動変更の要因が
  // 無くなった時点でここへ戻す。
  const manualStatusRef = useRef<PresenceStatus>("available");
  // 現在いずれかの会議室(kind: "conference")の中にいるかどうかは
  // insideConferenceZoneIdsRef(このファイル内で別途宣言)のサイズで判定する。
  // DM送受信・オンライン人数カウントに使う、認証済みSupabaseユーザーの
  // 安定ID(selfId.currentはブラウザごとのランダムなゲストIDで別物)。
  // handleJoin()が組み立てるPlayerState.userIdに使うため、入室操作より
  // 前(マウント直後)に取得しておく必要がある。
  const authUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!cancelled) authUserIdRef.current = user?.id ?? null;
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const keysDown = useRef<Set<string>>(new Set());
  // ダブルクリック移動の目的地(マップ座標)。表示に使わないためReactの
  // stateではなくrefだけで持つ。矢印キー/タッチ操作(=keysDownに何か
  // 入っている状態)が入力されたら即座にnullへ戻し、通常操作を優先する。
  const autoMoveTargetRef = useRef<{ x: number; y: number } | null>(null);
  // assetsReady stateの最新値をRAFループ(effect外)から読むためのref。
  const assetsReadyRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const proximityCircleRef = useRef<HTMLDivElement>(null);
  // 全体表示(2026-12追加)の今の倍率・表示位置(地図座標、範囲の中に収める
  // 前の生の値。実際に使う値はcomputeFullMapCamera()で範囲に収め直す)。
  const fullMapScaleRef = useRef(1);
  const fullMapCameraRef = useRef({ x: 0, y: 0 });
  // ドラッグ操作用(全体表示の間だけ使う)。pointerIdごとの現在位置、
  // 1本指ドラッグの開始位置(4px閾値の判定用)、2本指(ピンチ)の直前の
  // 距離・中心点を持つ。
  const fullMapPointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map(),
  );
  const fullMapDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const fullMapDraggingRef = useRef(false);
  const fullMapPinchRef = useRef<{
    dist: number;
    mid: { x: number; y: number };
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTime = useRef<number>(performance.now());

  // ---- 位置の描画をReactのstateから切り離すための仕組み ----
  // 毎フレームsetPlayersを呼ぶと画面全体が再描画され、複数人が同時に動くと
  // 負荷が高くなり通信が不安定になりやすい。そのため位置(x, y)の「見た目上の
  // 描画」はDOM操作で直接行い、Reactのstateは名前・アバター画像・マイク状態
  // など「頻繁には変わらない情報」だけを持つようにする。
  // avatarRefs: 各プレイヤーのAvatar DOM操作ハンドルを保持
  const avatarRefs = useRef<Map<string, AvatarHandle>>(new Map());
  // playerIdごとにref callbackを1つだけ生成してキャッシュする。以前は
  // JSXのmap内でインライン関数を毎回生成しており、参加者数に比例して
  // 「状態更新のたびに全員分のrefが付け外しされる」無駄が発生していた
  // (memo化されたAvatar自体の再描画はスキップされるが、refの関数参照が
  // 毎回変わるとReactはref付け外しだけは必ず行うため)。
  const avatarRefCallbacks = useRef<
    Map<string, (handle: AvatarHandle | null) => void>
  >(new Map());
  const getAvatarRefCallback = useCallback((id: string) => {
    let cb = avatarRefCallbacks.current.get(id);
    if (!cb) {
      cb = (handle) => {
        if (handle) {
          avatarRefs.current.set(id, handle);
          // 生成された直後、Reactが把握している最新座標を初期位置として
          // 反映しておく(次のrAFフレームまで座標(0,0)に見えてしまうのを
          // 防ぐ)。playersRefから読むことで、キャッシュしたコールバックが
          // 生成時点の古いpの値を参照し続けてしまう問題を避ける。
          if (id === selfId.current && selfState.current) {
            handle.updatePosition(selfState.current.x, selfState.current.y);
          } else {
            const pos = peerPositionsRef.current.get(id);
            const fallback = playersRef.current[id];
            handle.updatePosition(
              pos?.currentX ?? fallback?.x ?? 0,
              pos?.currentY ?? fallback?.y ?? 0,
            );
          }
        } else {
          avatarRefs.current.delete(id);
          avatarRefCallbacks.current.delete(id);
        }
      };
      avatarRefCallbacks.current.set(id, cb);
    }
    return cb;
  }, []);
  // 相手の位置の補間(interpolation)用。broadcastで届いた最新位置をtargetとして持ち、
  // 毎フレーム現在位置(current)をtargetへ滑らかに近づけて描画する。
  const peerPositionsRef = useRef<
    Map<
      string,
      { currentX: number; currentY: number; targetX: number; targetY: number }
    >
  >(new Map());
  // indigoモード専用の予測補間(先読み)用の状態(2026-11追加)。
  // peerPositionsRef(上記、実測値のtarget/current)はSupabaseモードの
  // 既存ロジックのままに保ち、こちらは追加で保持する別系統の状態。
  // 直近2点の実測値(baseX/Y・prevX/Y、それぞれの送信側時刻t)から速度
  // (vx/vy, px/秒)を算出し、次の実測値が届くまでの間その速度で位置を
  // 先読みする。USE_LEGACY_INTERPOLATION(デバッグ切替)がtrueの場合は
  // 参照されず、Supabaseモードと同じ現行方式(静的ターゲット+EASE_RATE)
  // のまま描画される。
  const indigoPeerMotionRef = useRef<
    Map<
      string,
      {
        // 直近に受信した実測値(次回受信時は「1つ前の受信」として速度
        // 計算に使う)。
        latest: { x: number; y: number; t: number; moving: boolean };
        receivedAt: number; // latestを受信した時刻(Date.now())
        vx: number;
        vy: number;
        // 直近の「通常(フォールバックでない)」実測間隔のEMA(ms)。
        // predictionCapMsの算出、および次回の「間隔が長すぎるか」判定に使う。
        typicalIntervalMs: number | null;
        predictionCapMs: number;
      }
    >
  >(new Map());
  // 相手ごとに「直近で位置broadcastを受信した時刻」を記録する。在室状況の
  // 自己修復(下のsuspectedGoneRef)が、実際には動いていて頻繁にbroadcastを
  // 送ってきている相手をpresenceスナップショットの瞬間的な欠落だけで
  // 誤って「不在」と判定しないようにするための参照。
  const lastMoveAtRef = useRef<Map<string, number>>(new Map());
  // presenceの"leave"イベントは、瞬間的なWebSocket再接続でも一度発火して
  // しまうことがある(即座に再trackされ在室状況自体は変わっていない)。
  // 即座に削除すると「実際は在室しているのに参加者一覧から名前が一瞬
  // 消える」症状になるため(2026-09報告)、猶予時間を置いてから、その
  // 間にpresenceへ戻ってきていないか確認したうえで削除する
  // (下のpresenceチャンネル接続エフェクト内で使用)。
  const pendingLeaveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const viewportRef = useRef({ width: 0, height: 0 });

  // 画面共有・ビデオ通話のエラーメッセージは5秒で自動的に消す
  useEffect(() => {
    if (!shareError) return;
    const timer = setTimeout(() => setShareError(null), 5000);
    return () => clearTimeout(timer);
  }, [shareError]);

  useEffect(() => {
    if (!callError) return;
    const timer = setTimeout(() => setCallError(null), 5000);
    return () => clearTimeout(timer);
  }, [callError]);

  useEffect(() => {
    if (!dmError) return;
    const timer = setTimeout(() => setDmError(null), 5000);
    return () => clearTimeout(timer);
  }, [dmError]);

  // playersの最新値をrefにも反映(effect外・イベントハンドラ外から
  // 最新状態を参照したい箇所で使う)
  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  useEffect(() => {
    remoteScreenStreamsRef.current = remoteScreenStreams;
  }, [remoteScreenStreams]);

  // ---- チャット:選択中の相手とのDMスレッドを読み込む ----
  // 参加者一覧でクリックされ、selectedPeerUserIdが変わるたびに、その相手との
  // 会話だけを取得する(相手を安定ID=auth.uid()で特定するため、リロード
  // しても同じ相手として履歴が引き継がれる)。
  useEffect(() => {
    if (!joined || !selectedPeerUserId) return;
    // 通知からのメンションジャンプ待ちが無い、通常のスレッド新規オープン/
    // 再オープンの場合のみ、読み込み完了時に一番下へスクロールする
    // (グループスレッドの読み込みと同じ考え方。2026-09-29のDMメンション
    // 通知対応で追加)。
    if (!pendingMentionScrollTargetRef.current) {
      dmForceScrollRef.current = true;
    }
    let cancelled = false;
    const myUserId = authUserIdRef.current;
    (async () => {
      type MessageRow = {
        id: string;
        sender_user_id: string;
        message: string;
        created_at: string;
        edited_at: string | null;
        deleted_at: string | null;
        image_path: string | null;
        thumbnail_path: string | null;
        chat_message_reactions?: Array<{ user_id: string; emoji: string }>;
      };
      const selectCols =
        "id, sender_user_id, message, created_at, edited_at, deleted_at, image_path, thumbnail_path, chat_message_reactions(user_id, emoji)";
      const orFilter = `and(sender_user_id.eq.${myUserId},recipient_user_id.eq.${selectedPeerUserId}),and(sender_user_id.eq.${selectedPeerUserId},recipient_user_id.eq.${myUserId})`;
      // rowsは以下いずれの経路でも最終的に「古い→新しい」の昇順で揃える。
      let rows: MessageRow[];
      const anchor = isMemberEntry
        ? null
        : pendingMentionScrollTargetRef.current;
      if (isMemberEntry) {
        // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
        const { data, error } = await supabase.rpc(
          "list_chat_messages_as_member",
          {
            target_room_id: roomId,
            peer_user_id: selectedPeerUserId,
          },
        );
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("チャット履歴の取得に失敗しました", error);
          setDmError(
            t("chat.historyFetchFailedWithReason", {
              reason: error.message ?? error.code ?? t("common.unknownError"),
            }),
          );
          return;
        }
        rows = (data ?? []) as MessageRow[];
      } else if (anchor) {
        // 通知一覧からのジャンプ待ちがある場合、「直近50件」だと対象
        // メッセージが範囲外(それより古い)のことがあるため、対象の
        // 送信時刻を基準に前後(前30件・後20件)をまとめて取得する
        // (グループスレッドの同種の処理と同じ考え方)。
        const [beforeRes, afterRes] = await Promise.all([
          supabase
            .from("chat_messages")
            .select(selectCols)
            .eq("room_id", roomId)
            .or(orFilter)
            .lte("created_at", anchor.createdAt)
            .order("created_at", { ascending: false })
            .limit(30),
          supabase
            .from("chat_messages")
            .select(selectCols)
            .eq("room_id", roomId)
            .or(orFilter)
            .gt("created_at", anchor.createdAt)
            .order("created_at", { ascending: true })
            .limit(20),
        ]);
        if (cancelled) return;
        if (beforeRes.error || afterRes.error) {
          // eslint-disable-next-line no-console
          console.error(
            "チャット履歴の取得に失敗しました",
            beforeRes.error ?? afterRes.error,
          );
          setDmError(t("chat.historyFetchFailed"));
          return;
        }
        rows = [
          ...((beforeRes.data ?? []) as MessageRow[]).slice().reverse(),
          ...((afterRes.data ?? []) as MessageRow[]),
        ];
      } else {
        const { data, error } = await supabase
          .from("chat_messages")
          .select(selectCols)
          .eq("room_id", roomId)
          .or(orFilter)
          .order("created_at", { ascending: false })
          .limit(50);
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("チャット履歴の取得に失敗しました", error);
          setDmError(
            t("chat.historyFetchFailedWithReason", {
              reason: error.message ?? error.code ?? t("common.unknownError"),
            }),
          );
          return;
        }
        rows = ((data ?? []) as MessageRow[]).slice().reverse();
      }
      const reactionsByMessageId = new Map<
        string,
        Array<{ user_id: string; emoji: string }>
      >();
      if (isMemberEntry) {
        // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
        const messageIds = rows.map((row) => row.id);
        if (messageIds.length > 0) {
          const { data: reactionRows, error: reactionError } =
            await supabase.rpc("list_chat_message_reactions_as_member", {
              p_message_ids: messageIds,
            });
          if (reactionError) {
            // eslint-disable-next-line no-console
            console.error("リアクションの取得に失敗しました", reactionError);
          } else {
            for (const r of (reactionRows ?? []) as Array<{
              message_id: string;
              user_id: string;
              emoji: string;
            }>) {
              const list = reactionsByMessageId.get(r.message_id) ?? [];
              list.push({ user_id: r.user_id, emoji: r.emoji });
              reactionsByMessageId.set(r.message_id, list);
            }
          }
        }
      }
      if (cancelled) return;
      // rowsは上のどの経路でも既に昇順(古い→新しい)に揃えてあるため、
      // ここでの追加の並べ替えは不要。
      const messages: DmMessage[] = rows
        // 削除済みメッセージは一覧に表示しない(吹き出し自体を残さない)。
        .filter((row) => !row.deleted_at)
        .map((row) => ({
          id: row.id,
          senderUserId: row.sender_user_id,
          isSelf: row.sender_user_id === myUserId,
          message: row.message,
          createdAt: row.created_at,
          editedAt: row.edited_at,
          deletedAt: row.deleted_at,
          imagePath: row.image_path,
          thumbnailPath: row.thumbnail_path,
          reactions: (
            isMemberEntry
              ? (reactionsByMessageId.get(row.id) ?? [])
              : (row.chat_message_reactions ?? [])
          ).map((r) => ({ userId: r.user_id, emoji: r.emoji })),
        }));
      // 2026-09報告のバグ修正: 上の「!pendingMentionScrollTargetRef.current
      // ならdmForceScrollRef=trueにする」はfetch開始前(この非同期処理の
      // 前)に一度だけ行っていたため、選択直後にキャッシュ済みの(短い・
      // 古い)dmThreadsを対象にスクロール制御effectが先に発火してフラグを
      // 消費してしまい、その後この実際の取得結果でdmThreadsが更新されて
      // effectが再発火した時点ではフラグが既にfalseに戻っていて、最新
      // メッセージまでスクロールされない(=開いた時に古いメッセージが
      // 見えたままになる)ことがあった。anchor(通知からのジャンプ)が
      // 無い通常オープンの場合は、実際にdmThreadsへ反映する直前にも
      // 改めてtrueにし、この後発火するスクロール制御effectで確実に
      // 一番下までスクロールされるようにする。
      if (!anchor) {
        dmForceScrollRef.current = true;
      }
      setDmThreads((prev) => ({ ...prev, [selectedPeerUserId]: messages }));
      // スレッドを開いたので未読を消す(ローカル表示用)。
      setUnreadFromPeers((prev) =>
        prev[selectedPeerUserId] ? { ...prev, [selectedPeerUserId]: 0 } : prev,
      );
      // タブの未読合計バッジを、スレッドを開いた時点で即座に反映する
      // (以前は一覧の再取得タイミング任せで、開いてもすぐには減らなかった)。
      setChatThreads((prev) =>
        prev.map((t) =>
          !t.isGroup && t.threadId === selectedPeerUserId
            ? { ...t, unreadCount: 0 }
            : t,
        ),
      );
      // 既読位置をサーバー側にも保存する(ログインし直しても未読数が
      // 保持されるようにするため)。chat_read_stateのRLSはuser_id=
      // auth.uid()のみで判定しておりアカウント所属を問わないため、
      // viewOnlyでもそのまま呼べる(2026-08-30修正: 以前はここを
      // viewOnly除外していたため、viewOnlyでは開いても未読数が
      // 減らない不具合になっていた)。
      supabase
        .rpc("mark_chat_thread_read", {
          p_room_id: roomId,
          p_peer_user_id: selectedPeerUserId,
        })
        .then(({ error: markError }) => {
          if (markError) {
            // eslint-disable-next-line no-console
            console.error("既読位置の保存に失敗しました", markError);
          }
        });
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, roomId, supabase, isMemberEntry, selectedPeerUserId]);

  // ---- 通知一覧からのジャンプ(DM版):対象メッセージまでスクロール+
  // 一時強調 ----(2026-09-29追加、DMメンション通知対応。グループの
  // 同種の処理と全く同じ考え方)
  useEffect(() => {
    const target = pendingMentionScrollTargetRef.current;
    if (!target || !selectedPeerUserId) return;
    const thread = dmThreads[selectedPeerUserId];
    if (!thread || !thread.some((m) => m.id === target.messageId)) return;
    const targetId = target.messageId;
    pendingMentionScrollTargetRef.current = null;
    requestAnimationFrame(() => {
      dmBubbleRefs.current[targetId]?.scrollIntoView({
        block: "center",
        behavior: "smooth",
      });
    });
    setHighlightedDmMessageId(targetId);
    const timer = window.setTimeout(
      () => setHighlightedDmMessageId(null),
      2000,
    );
    return () => window.clearTimeout(timer);
  }, [dmThreads, selectedPeerUserId]);

  // ---- チャット:選択中のグループスレッドを読み込む ----
  // グループのSELECT/INSERT RLSはchat_group_members.user_id=auth.uid()
  // のみで判定しており、profiles経由のアカウント所属は問わないため、
  // viewOnly(招待URL経由の一時閲覧。profiles.account_idを書き換えない
  // 設計)でも通常のクエリでそのまま読み書きできる(2026-08-30に判明・
  // 修正: 以前はここでviewOnlyを一律除外していたため、viewOnlyの人が
  // 招待されたグループのメッセージを一切見られなかった)。
  useEffect(() => {
    if (!joined || !selectedGroupId) return;
    let cancelled = false;
    const myUserId = authUserIdRef.current;
    // 通知からのメンションジャンプ待ちが無い、通常のスレッド新規オープン/
    // 再オープンの場合のみ、読み込み完了時に一番下へスクロールする。
    if (!pendingMentionScrollTargetRef.current) {
      groupForceScrollRef.current = true;
    }
    type MessageRow = {
      id: string;
      sender_user_id: string;
      sender_name: string;
      message: string;
      created_at: string;
      deleted_at: string | null;
      is_system: boolean;
      image_path: string | null;
      thumbnail_path: string | null;
      chat_message_reactions?: Array<{ user_id: string; emoji: string }>;
    };
    const selectCols =
      "id, sender_user_id, sender_name, message, created_at, deleted_at, is_system, image_path, thumbnail_path, chat_message_reactions(user_id, emoji)";
    (async () => {
      // 通知一覧からのジャンプ待ちがある場合、「直近50件」だと対象メッセージ
      // が範囲外(それより古い)のことがあるため、対象の送信時刻を基準に
      // 前後(前30件・後20件)をまとめて取得し、範囲内に必ず含めるように
      // する。通常時は従来通り「直近50件」を取得する。
      const anchor = pendingMentionScrollTargetRef.current;
      let rows: MessageRow[];
      if (anchor) {
        const [beforeRes, afterRes] = await Promise.all([
          supabase
            .from("chat_messages")
            .select(selectCols)
            .eq("room_id", roomId)
            .eq("group_id", selectedGroupId)
            .lte("created_at", anchor.createdAt)
            .order("created_at", { ascending: false })
            .limit(30),
          supabase
            .from("chat_messages")
            .select(selectCols)
            .eq("room_id", roomId)
            .eq("group_id", selectedGroupId)
            .gt("created_at", anchor.createdAt)
            .order("created_at", { ascending: true })
            .limit(20),
        ]);
        if (cancelled) return;
        if (beforeRes.error || afterRes.error) {
          // eslint-disable-next-line no-console
          console.error(
            "グループチャット履歴の取得に失敗しました",
            beforeRes.error ?? afterRes.error,
          );
          setGroupError(t("chat.groupHistoryFetchFailed"));
          return;
        }
        rows = [
          ...((beforeRes.data ?? []) as MessageRow[]).slice().reverse(),
          ...((afterRes.data ?? []) as MessageRow[]),
        ];
      } else {
        const { data, error } = await supabase
          .from("chat_messages")
          .select(selectCols)
          .eq("room_id", roomId)
          .eq("group_id", selectedGroupId)
          .order("created_at", { ascending: false })
          .limit(50);
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("グループチャット履歴の取得に失敗しました", error);
          setGroupError(
            t("chat.groupHistoryFetchFailedWithReason", {
              reason: error.message ?? error.code ?? t("common.unknownError"),
            }),
          );
          return;
        }
        rows = ((data ?? []) as MessageRow[]).slice().reverse();
      }
      const messages: GroupMessage[] = rows
        .filter((row) => !row.deleted_at)
        .map((row) => ({
          id: row.id,
          senderUserId: row.sender_user_id,
          senderName: row.sender_name,
          isSelf: row.sender_user_id === myUserId,
          message: row.message,
          createdAt: row.created_at,
          deletedAt: row.deleted_at,
          isSystem: row.is_system,
          imagePath: row.image_path,
          thumbnailPath: row.thumbnail_path,
          reactions: (row.chat_message_reactions ?? []).map((r) => ({
            userId: r.user_id,
            emoji: r.emoji,
          })),
        }));
      // 2026-09報告のバグ修正: DM版(dmForceScrollRef)と同じ理由。fetch
      // 開始前に一度だけgroupForceScrollRef=trueにしていたが、選択直後に
      // キャッシュ済みの古いgroupThreadsを対象にスクロール制御effectが
      // 先に発火してフラグを消費してしまい、実際の取得結果への反映時には
      // 最新メッセージまでスクロールされないことがあった。
      if (!anchor) {
        groupForceScrollRef.current = true;
      }
      setGroupThreads((prev) => ({ ...prev, [selectedGroupId]: messages }));
      // タブの未読合計バッジを、スレッドを開いた時点で即座に反映する
      // (以前は一覧の再取得タイミング任せで、開いてもすぐには減らなかった)。
      setChatThreads((prev) =>
        prev.map((t) =>
          t.isGroup && t.threadId === selectedGroupId
            ? { ...t, unreadCount: 0 }
            : t,
        ),
      );
      // chat_group_read_stateのRLSもuser_id=auth.uid()のみで判定して
      // おりアカウント所属を問わないため、viewOnlyでもそのまま呼べる
      // (2026-08-30修正: 前回viewOnly除外にしたのは誤りだった)。
      supabase
        .rpc("mark_chat_group_read", { p_group_id: selectedGroupId })
        .then(({ error: markError }) => {
          if (markError) {
            // eslint-disable-next-line no-console
            console.error("既読位置の保存に失敗しました", markError);
          }
        });
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, roomId, supabase, selectedGroupId]);

  // グループチャットのスクロール位置制御。groupForceScrollRefがtrueの
  // 間だけ一番下へスクロールしてフラグを消費する(DMのdmForceScrollRefと
  // 同じ考え方)。通知からのメンションジャンプ待ち・過去ログ閲覧中の新着
  // では立てないため、意図せず一番下へ戻されることが無い。
  useEffect(() => {
    if (!selectedGroupId) return;
    const el = groupScrollRef.current;
    if (!el) return;
    if (groupForceScrollRef.current) {
      groupForceScrollRef.current = false;
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [selectedGroupId, groupThreads]);

  // ---- 通知一覧からのジャンプ:対象メッセージまでスクロール+一時強調 ----
  useEffect(() => {
    const target = pendingMentionScrollTargetRef.current;
    if (!target || !selectedGroupId) return;
    const thread = groupThreads[selectedGroupId];
    if (!thread || !thread.some((m) => m.id === target.messageId)) return;
    const targetId = target.messageId;
    pendingMentionScrollTargetRef.current = null;
    requestAnimationFrame(() => {
      groupBubbleRefs.current[targetId]?.scrollIntoView({
        block: "center",
        behavior: "smooth",
      });
    });
    setHighlightedGroupMessageId(targetId);
    const timer = window.setTimeout(
      () => setHighlightedGroupMessageId(null),
      2000,
    );
    return () => window.clearTimeout(timer);
  }, [groupThreads, selectedGroupId]);

  // ---- グループチャット:@メンション用のメンバー表示名一覧を取得する ----
  useEffect(() => {
    if (!joined || !selectedGroupId) {
      setGroupMembers([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc(
        "list_chat_group_member_names",
        { p_group_id: selectedGroupId },
      );
      if (cancelled) return;
      if (error) {
        // eslint-disable-next-line no-console
        console.error("グループメンバー一覧の取得に失敗しました", error);
        return;
      }
      setGroupMembers(
        (data ?? []).map(
          (row: { user_id: string; display_name: string }) => ({
            userId: row.user_id,
            displayName: row.display_name,
          }),
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, selectedGroupId, supabase]);

  // ---- チャットタブ:やり取りした相手ごとの最新メッセージ一覧を読み込む ----
  // 個別スレッドを開いていない間、常に取得する(以前はsidebarTab==="chat"
  // の間だけに限定していたため、参加者/設定タブを見ている間に来た新着は
  // chatThreadsRefreshTriggerが増えても再取得されず、「チャット」タブの
  // 未読バッジがリアルタイムに反映されない不具合があった。2026-09-02
  // 報告)。新着DM/グループDM受信時にはchatThreadsRefreshTriggerを介して
  // 再取得する(未読数・並び順を最新化)。
  useEffect(() => {
    if (!joined) return;
    if (selectedPeerUserId || selectedGroupId) return;
    let cancelled = false;
    setChatThreadsLoading(true);
    setChatThreadsError(null);
    (async () => {
      const { data, error } = isMemberEntry
        ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          await supabase.rpc("list_chat_threads_as_member", {
            target_room_id: roomId,
          })
        : await supabase.rpc("list_chat_threads", {
            p_room_id: roomId,
          });
      if (cancelled) return;
      setChatThreadsLoading(false);
      if (error) {
        // eslint-disable-next-line no-console
        console.error("チャット一覧の取得に失敗しました", error);
        setChatThreadsError(
          t("chat.threadListFetchFailedWithReason", {
            reason: error.message ?? error.code ?? t("common.unknownError"),
          }),
        );
        return;
      }
      const rows = (data ?? []) as Array<{
        thread_id: string;
        is_group: boolean;
        thread_name: string;
        last_message: string;
        last_message_at: string;
        unread_count: number;
      }>;
      setChatThreads(
        rows.map((row) => ({
          threadId: row.thread_id,
          isGroup: row.is_group,
          threadName: row.thread_name,
          lastMessage: row.last_message,
          lastMessageAt: row.last_message_at,
          unreadCount: row.unread_count,
        })),
      );
      myGroupIdsRef.current = new Set(
        rows.filter((row) => row.is_group).map((row) => row.thread_id),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [
    joined,
    roomId,
    supabase,
    isMemberEntry,
    selectedPeerUserId,
    selectedGroupId,
    chatThreadsRefreshTrigger,
  ]);

  // ---- 通知:@メンション一覧を取得する ----
  // chat_mentionsのSELECT RLSはmentioned_user_id=auth.uid()のみで判定して
  // おりアカウント所属を問わないため、viewOnlyでもそのまま呼べる。
  useEffect(() => {
    if (!joined) return;
    const myUserId = authUserIdRef.current;
    if (!myUserId) return;
    let cancelled = false;
    setMentionsLoading(true);
    setMentionsError(null);
    (async () => {
      const { data, error } = await supabase
        .from("chat_mentions")
        .select(
          "id, message_id, group_id, recipient_user_id, mentioner_user_id, mentioner_name, is_everyone, created_at, read_at, chat_groups(name)",
        )
        .eq("mentioned_user_id", myUserId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (cancelled) return;
      if (error) {
        setMentionsLoading(false);
        // eslint-disable-next-line no-console
        console.error("通知の取得に失敗しました", error);
        setMentionsError(
          t("notifications.fetchFailedWithReason", {
            reason: error.message ?? error.code ?? t("common.unknownError"),
          }),
        );
        return;
      }
      const rows = (data ?? []) as Array<{
        id: string;
        message_id: string;
        group_id: string | null;
        recipient_user_id: string | null;
        mentioner_user_id: string;
        mentioner_name: string;
        is_everyone: boolean;
        created_at: string;
        read_at: string | null;
        chat_groups: Array<{ name: string | null }> | null;
      }>;
      // メッセージ本文・正確な送信時刻は、chat_mentionsからの埋め込み
      // SELECTだと(関係が正しく解決されず)確実に取れなかったため、
      // メッセージIDをまとめて渡す別クエリで取得して突き合わせる
      // (グループスレッド読み込みと同じ、素朴な.from("chat_messages")
      // クエリなので確実に動く)。
      const messageIds = Array.from(new Set(rows.map((r) => r.message_id)));
      const messageById = new Map<
        string,
        { created_at: string; message: string }
      >();
      if (messageIds.length > 0) {
        const { data: messageRows, error: messageError } = await supabase
          .from("chat_messages")
          .select("id, created_at, message")
          .in("id", messageIds);
        if (cancelled) return;
        if (messageError) {
          // eslint-disable-next-line no-console
          console.error("通知本文の取得に失敗しました", messageError);
        } else {
          for (const m of (messageRows ?? []) as Array<{
            id: string;
            created_at: string;
            message: string;
          }>) {
            messageById.set(m.id, {
              created_at: m.created_at,
              message: m.message,
            });
          }
        }
      }
      // メンションしてきた相手の表示名は、chat_mentions.mentioner_nameだと
      // 送信時点のスナップショットのままで、後から表示名を変えても通知
      // 一覧の表示は古いままだった(2026-09報告)。list_mentioner_names経由
      // (自分宛てのメンションで実際に名前が出たことのある相手に限定した
      // SECURITY DEFINER関数。profilesは本人しかSELECTできないRLSのため
      // 直接は取得できない)で最新のdisplay_nameを取得し、優先的に使う。
      // 取得できなかった相手(関数エラー等)のみスナップショットを使う。
      const mentionerUserIds = Array.from(
        new Set(rows.map((r) => r.mentioner_user_id)),
      );
      const mentionerNameById = new Map<string, string>();
      if (mentionerUserIds.length > 0) {
        const { data: mentionerRows, error: mentionerError } =
          await supabase.rpc("list_mentioner_names", {
            p_mentioner_user_ids: mentionerUserIds,
          });
        if (cancelled) return;
        if (mentionerError) {
          // eslint-disable-next-line no-console
          console.error("メンション相手の表示名取得に失敗しました", mentionerError);
        } else {
          for (const m of (mentionerRows ?? []) as Array<{
            user_id: string;
            display_name: string;
          }>) {
            mentionerNameById.set(m.user_id, m.display_name);
          }
        }
      }
      setMentionsLoading(false);
      setMentions(
        rows.map((row) => {
          const message = messageById.get(row.message_id);
          return {
            id: row.id,
            messageId: row.message_id,
            groupId: row.group_id,
            groupName: row.chat_groups?.[0]?.name ?? t("group.fallbackName"),
            mentionerUserId: row.mentioner_user_id,
            mentionerName:
              mentionerNameById.get(row.mentioner_user_id) ??
              row.mentioner_name,
            isEveryone: row.is_everyone,
            createdAt: row.created_at,
            readAt: row.read_at,
            messageCreatedAt: message?.created_at ?? row.created_at,
            messagePreview: message?.message ?? "",
          };
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, supabase, mentionsRefreshTrigger]);

  // 通知タップ:既読化してから、対象グループスレッドの該当メッセージへ
  // ジャンプする。
  const handleMentionClick = useCallback(
    (mention: MentionNotification) => {
      if (!mention.readAt) {
        setMentions((prev) =>
          prev.map((m) =>
            m.id === mention.id ? { ...m, readAt: new Date().toISOString() } : m,
          ),
        );
        supabase
          .from("chat_mentions")
          .update({ read_at: new Date().toISOString() })
          .eq("id", mention.id)
          .then(({ error }) => {
            if (error) {
              // eslint-disable-next-line no-console
              console.error("通知の既読化に失敗しました", error);
            }
          });
      }
      pendingMentionScrollTargetRef.current = {
        messageId: mention.messageId,
        createdAt: mention.messageCreatedAt,
      };
      // groupId/mentionerUserIdはchat_mentionsと同じくどちらか一方だけが
      // 埋まる。DM通知(groupId === null)の場合、遷移先はメンションして
      // きた相手(mentionerUserId)とのスレッド。
      if (mention.groupId) {
        setSelectedPeerUserId(null);
        setSelectedGroupId(mention.groupId);
      } else {
        setSelectedGroupId(null);
        setSelectedPeerUserId(mention.mentionerUserId);
      }
      setSidebarTab("chat");
    },
    [supabase],
  );

  // ---- チャット:表示中のスレッドが更新されるたびにスクロール位置を制御する ----
  // dmForceScrollRef(送信直後・スレッドを開いた直後・最下部付近での新着)が
  // trueなら一番下へスクロールしてフラグを消費する。falseのまま更新された
  // (=最下部から離れて過去ログを見ている間の新着)場合は自動スクロールせず、
  // 下向き矢印ボタンを表示する。
  useEffect(() => {
    if (!selectedPeerUserId) return;
    const el = dmScrollRef.current;
    if (!el) return;
    if (dmForceScrollRef.current) {
      dmForceScrollRef.current = false;
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
      setShowDmScrollButton(false);
    } else {
      setShowDmScrollButton(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPeerUserId, dmThreads[selectedPeerUserId ?? ""]]);

  // ---- β版の同時接続数カウント用ハートビート ----
  // 全顧客合計のオンライン人数(online_sessions)を30秒おきに更新する。
  // 上限判定自体はアカウント作成時(app/plan/actions.ts)側で行うため、
  // ここでは自分が「オンライン」であることを記録するだけでよい。
  useEffect(() => {
    if (!joined) return;
    let cancelled = false;
    const heartbeat = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled || !user) return;
      const { error } = await supabase
        .from("online_sessions")
        .upsert({ user_id: user.id, last_seen_at: new Date().toISOString() });
      if (error) {
        // eslint-disable-next-line no-console
        console.error("オンライン人数の記録に失敗しました", error);
      }
    };
    heartbeat();
    const interval = setInterval(heartbeat, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [joined, supabase]);

  // テキスト送信・画像送信で共通の本体部分(RLS/viewOnlyの2経路振り分け・
  // ローカル反映・Realtime配信)。戻り値は送信に成功したかどうか
  // (呼び出し元が失敗時に入力欄の文面を復元できるように)。
  const postDmMessage = useCallback(
    async (
      text: string,
      imagePath: string | null,
      thumbnailPath: string | null = null,
    ) => {
      const peerUserId = selectedPeerUserId;
      if ((!text && !imagePath) || !selfState.current || !peerUserId || dmSending) {
        return false;
      }
      const senderName = selfState.current.name;
      const myUserId = authUserIdRef.current;
      setDmError(null);
      setDmSending(true);
      try {
        const { data, error } = isMemberEntry
          ? await (async () => {
              // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
              const res = await supabase.rpc("send_chat_message_as_member", {
                target_room_id: roomId,
                recipient_user_id: peerUserId,
                sender_name: senderName,
                message: text,
                p_image_path: imagePath,
                p_thumbnail_path: thumbnailPath,
              });
              return { data: res.data?.[0] ?? null, error: res.error };
            })()
          : await supabase
              .from("chat_messages")
              .insert({
                room_id: roomId,
                sender_user_id: myUserId,
                recipient_user_id: peerUserId,
                sender_name: senderName,
                message: text,
                image_path: imagePath,
                thumbnail_path: thumbnailPath,
              })
              .select("id, created_at")
              .single();
        if (error || !data || !myUserId) {
          // eslint-disable-next-line no-console
          console.error("チャットメッセージの送信に失敗しました", error);
          setDmError(t("common.sendFailedRetry"));
          return false;
        }
        dmForceScrollRef.current = true;
        setDmThreads((prev) => ({
          ...prev,
          [peerUserId]: [
            ...(prev[peerUserId] ?? []),
            {
              id: data.id,
              senderUserId: myUserId,
              isSelf: true,
              message: text,
              createdAt: data.created_at,
              editedAt: null,
              deletedAt: null,
              imagePath,
              thumbnailPath,
              reactions: [],
            },
          ],
        }));
        channelRef.current?.httpSend("dm", {
          id: data.id,
          originId: selfId.current,
          senderUserId: myUserId,
          recipientUserId: peerUserId,
          senderName,
          message: text,
          createdAt: data.created_at,
          imagePath,
          thumbnailPath,
        });
        // @メンション(@<相手の表示名>)を含む場合、通知を作成する
        // (2026-09-29追加。グループチャットのcreate_chat_mentions呼び出しと
        // 同じ考え方)。表示上のハイライト(renderTextWithMentions)と対になる
        // extractDmMentionで判定するため、色が付いた部分=通知が作られる
        // 部分が常に一致する。相手の現在の表示名は、オンライン中はplayers
        // (playerList)由来、そうでなければlist_chat_threads由来の
        // threadNameにフォールバックする(入力欄の@候補・ヘッダー表示と
        // 同じ名前解決)。
        if (text) {
          const peerName =
            Object.values(players).find((p) => p.userId === peerUserId)
              ?.name ??
            chatThreads.find((t) => !t.isGroup && t.threadId === peerUserId)
              ?.threadName ??
            null;
          if (extractDmMention(text, peerName)) {
            const { error: mentionError } = isMemberEntry
              ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
                await supabase.rpc("create_dm_mention_as_member", {
                  p_message_id: data.id,
                  p_mentioner_name: senderName,
                })
              : await supabase.rpc("create_dm_mention", {
                  p_message_id: data.id,
                  p_mentioner_name: senderName,
                });
            if (mentionError) {
              // eslint-disable-next-line no-console
              console.error("メンション通知の作成に失敗しました", mentionError);
            } else {
              // グループと同じ"mention"broadcastイベントを再利用する
              // (受信側ハンドラはgroupIdを見ておらず、everyone/
              // mentionedUserIdsのみで判定するため、groupId: nullのまま
              // 流用できる)。
              channelRef.current?.httpSend("mention", {
                originId: selfId.current,
                groupId: null,
                everyone: false,
                mentionedUserIds: [peerUserId],
              });
            }
          }
        }
        return true;
      } catch (err) {
        // 2026-09 QA指摘: 以前はcatchが無く、送信処理中に例外が発生すると
        // (Supabaseクライアント側の想定外の例外等)エラーメッセージが
        // 一切表示されないまま呼び出し元へ例外が伝播し、入力欄の文面も
        // 復元されない経路があった。
        // eslint-disable-next-line no-console
        console.error("チャットメッセージの送信に失敗しました", err);
        setDmError(t("common.sendFailedRetry"));
        return false;
      } finally {
        setDmSending(false);
      }
    },
    [
      dmSending,
      roomId,
      selectedPeerUserId,
      supabase,
      isMemberEntry,
      players,
      chatThreads,
    ],
  );

  // グループチャットの送信(画像添付・編集・削除は1対1と異なり非対応)。
  // グループのINSERT RLSはchat_group_members.user_id=auth.uid()のみで
  // 判定しており、profiles経由のアカウント所属は問わないため、viewOnly
  // でもそのままこのINSERTが通る(トークン検証の専用RPCは不要)。
  // テキスト送信・画像送信で共通の本体部分(postDmMessageと同じ考え方)。
  const postGroupMessage = useCallback(
    async (
      text: string,
      imagePath: string | null,
      thumbnailPath: string | null = null,
    ) => {
      const groupId = selectedGroupId;
      if (
        (!text && !imagePath) ||
        !selfState.current ||
        !groupId ||
        groupSending
      ) {
        return false;
      }
      const senderName = selfState.current.name;
      const myUserId = authUserIdRef.current;
      if (!myUserId) return false;
      setGroupError(null);
      setGroupSending(true);
      try {
        const { data, error } = await supabase
          .from("chat_messages")
          .insert({
            room_id: roomId,
            sender_user_id: myUserId,
            group_id: groupId,
            sender_name: senderName,
            message: text,
            image_path: imagePath,
            thumbnail_path: thumbnailPath,
          })
          .select("id, created_at")
          .single();
        if (error || !data) {
          // eslint-disable-next-line no-console
          console.error("グループメッセージの送信に失敗しました", error);
          setGroupError(t("common.sendFailedRetry"));
          return false;
        }
        groupForceScrollRef.current = true;
        setGroupThreads((prev) => ({
          ...prev,
          [groupId]: [
            ...(prev[groupId] ?? []),
            {
              id: data.id,
              senderUserId: myUserId,
              senderName,
              isSelf: true,
              message: text,
              createdAt: data.created_at,
              deletedAt: null,
              isSystem: false,
              imagePath,
              thumbnailPath,
              reactions: [],
            },
          ],
        }));
        channelRef.current?.httpSend("group-dm", {
          id: data.id,
          originId: selfId.current,
          groupId,
          senderUserId: myUserId,
          senderName,
          message: text,
          createdAt: data.created_at,
          isSystem: false,
          imagePath,
          thumbnailPath,
        });
        // @メンション(@全員/@メンバー表示名)を含む場合、通知を作成する。
        // 表示上のハイライト(renderTextWithMentions)と対になる
        // extractGroupMentionsで判定するため、色が付いた部分=通知が
        // 作られる部分が常に一致する。
        if (text) {
          const { everyone, userIds } = extractGroupMentions(
            text,
            groupMembers,
          );
          if (everyone || userIds.length > 0) {
            const { error: mentionError } = await supabase.rpc(
              "create_chat_mentions",
              {
                p_message_id: data.id,
                p_group_id: groupId,
                p_mentioner_name: senderName,
                p_mention_everyone: everyone,
                p_mentioned_user_ids: userIds,
              },
            );
            if (mentionError) {
              // eslint-disable-next-line no-console
              console.error("メンション通知の作成に失敗しました", mentionError);
            } else {
              channelRef.current?.httpSend("mention", {
                originId: selfId.current,
                groupId,
                everyone,
                mentionedUserIds: userIds,
              });
            }
          }
        }
        setChatThreadsRefreshTrigger((n) => n + 1);
        return true;
      } catch (err) {
        // 2026-09 QA指摘: postDmMessageと同じ理由でcatchを追加(想定外の
        // 例外発生時にエラー表示なしで入力内容が失われるのを防ぐ)。
        // eslint-disable-next-line no-console
        console.error("グループメッセージの送信に失敗しました", err);
        setGroupError(t("common.sendFailedRetry"));
        return false;
      } finally {
        setGroupSending(false);
      }
    },
    [groupSending, roomId, selectedGroupId, supabase, groupMembers],
  );

  // グループチャット作成モーダルの「作成」ボタン。
  const handleCreateGroup = useCallback(async () => {
    if (createGroupSelectedIds.size === 0 || creatingGroup) return;
    const myUserId = authUserIdRef.current;
    setCreatingGroup(true);
    setCreateGroupError(null);
    try {
      const memberUserIds = Array.from(createGroupSelectedIds);
      // 自分を含めた選択メンバーの集合が完全一致する既存のグループが
      // あれば新規作成せずalready_existed:trueで返す(2026-08-30追加。
      // 重複作成防止)。
      const { data, error } = isMemberEntry
        ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          await supabase
            .rpc("create_chat_group_as_member", {
              target_room_id: roomId,
              p_member_user_ids: memberUserIds,
            })
            .single()
        : await supabase
            .rpc("create_chat_group", {
              p_room_id: roomId,
              p_member_user_ids: memberUserIds,
            })
            .single();
      if (error || !data) {
        // eslint-disable-next-line no-console
        console.error("グループチャットの作成に失敗しました", error);
        setCreateGroupError(
          t("group.createFailedRetry"),
        );
        return;
      }
      const result = data as { group_id: string; already_existed: boolean };
      if (result.already_existed) {
        setCreateGroupError(t("group.alreadyExists"));
        return;
      }
      const newGroupId = result.group_id;
      myGroupIdsRef.current.add(newGroupId);
      setShowCreateGroupModal(false);
      setCreateGroupSelectedIds(new Set());
      setSelectedPeerUserId(null);
      setSelectedGroupId(newGroupId);
      setChatThreadsRefreshTrigger((n) => n + 1);
      // 招待した他のメンバーへ、新規グループ作成をリアルタイムで知らせる
      // (これが無いと、メッセージが1件も無い間は相手の一覧に表示されず、
      // 相手が気づかずグループを重複作成してしまう不具合があった)。
      if (myUserId) {
        channelRef.current?.httpSend("group-created", {
          originId: selfId.current,
          groupId: newGroupId,
          memberUserIds,
        });
      }
    } finally {
      setCreatingGroup(false);
    }
  }, [
    createGroupSelectedIds,
    creatingGroup,
    roomId,
    supabase,
    isMemberEntry,
  ]);

  // グループ名変更。メンバーなら誰でも変更できる。
  const handleRenameGroupSave = useCallback(async () => {
    if (!renamingGroupId || renamingGroupSaving) return;
    const groupId = renamingGroupId;
    const trimmedName = renameGroupInput.trim();
    setRenamingGroupSaving(true);
    setRenameGroupError(null);
    try {
      const { error } = await supabase.rpc("rename_chat_group", {
        p_group_id: groupId,
        p_name: renameGroupInput,
      });
      if (error) {
        // eslint-disable-next-line no-console
        console.error("グループ名の変更に失敗しました", error);
        setRenameGroupError(
          t("group.renameFailedRetry"),
        );
        return;
      }
      setRenamingGroupId(null);
      // 他のメンバーへリアルタイムで反映する。空欄保存(=自動生成名に
      // 戻す)の場合、フォールバック名の計算はサーバー(list_chat_threads)
      // に委ねるため、自分・相手ともに一覧を再取得させるだけにする。
      if (trimmedName) {
        setChatThreads((prev) =>
          prev.map((t) =>
            t.isGroup && t.threadId === groupId
              ? { ...t, threadName: trimmedName }
              : t,
          ),
        );
      } else {
        setChatThreadsRefreshTrigger((n) => n + 1);
      }
      channelRef.current?.httpSend("group-renamed", {
        originId: selfId.current,
        groupId,
        name: trimmedName || null,
      });
    } finally {
      setRenamingGroupSaving(false);
    }
  }, [renamingGroupId, renameGroupInput, renamingGroupSaving, supabase]);

  // グループからの退出(メンバーなら誰でも可能。ハードデリートではなく、
  // LINE/Teams等と同様「自分の画面から消え、他のメンバーには退出通知
  // メッセージだけが残る」挙動にする。他のメンバーへは通常のグループ
  // メッセージ(is_system:true)として配信するため、group-dmイベントを
  // そのまま使う(専用のgroup-deletedイベントは廃止した)。
  const handleLeaveGroupConfirm = useCallback(async () => {
    if (!leavingGroupId || leavingGroupBusy) return;
    const groupId = leavingGroupId;
    setLeavingGroupBusy(true);
    setLeaveGroupError(null);
    try {
      const { data, error } = await supabase
        .rpc("leave_chat_group", { p_group_id: groupId })
        .single();
      if (error || !data) {
        // eslint-disable-next-line no-console
        console.error("グループからの退出に失敗しました", error);
        setLeaveGroupError(
          t("group.leaveFailedRetry"),
        );
        return;
      }
      const leftMessage = data as {
        id: string;
        created_at: string;
        message: string;
        sender_name: string;
        deleted_image_paths: string[] | null;
        deleted_thumbnail_paths: string[] | null;
      };
      channelRef.current?.httpSend("group-dm", {
        id: leftMessage.id,
        originId: selfId.current,
        groupId,
        senderUserId: authUserIdRef.current,
        senderName: leftMessage.sender_name,
        message: leftMessage.message,
        createdAt: leftMessage.created_at,
        isSystem: true,
      });
      myGroupIdsRef.current.delete(groupId);
      setChatThreads((prev) => prev.filter((t) => t.threadId !== groupId));
      setGroupThreads((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
      if (selectedGroupId === groupId) {
        setSelectedGroupId(null);
      }
      setLeavingGroupId(null);
      // 自分が最後のメンバーで、グループごと削除された場合、DBの行は
      // leave_chat_group側でcascade削除済みだが、添付画像のStorage実体は
      // SQLのDELETEだけでは消えないため、ここでService Role経由の
      // 削除APIを呼ぶ(cronの保管期間切れ削除と同じ理由・同じ方針)。
      if (
        (leftMessage.deleted_image_paths &&
          leftMessage.deleted_image_paths.length > 0) ||
        (leftMessage.deleted_thumbnail_paths &&
          leftMessage.deleted_thumbnail_paths.length > 0)
      ) {
        fetch("/api/chat/cleanup-group-images", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imagePaths: leftMessage.deleted_image_paths ?? [],
            thumbnailPaths: leftMessage.deleted_thumbnail_paths ?? [],
          }),
        }).catch((err) => {
          // eslint-disable-next-line no-console
          console.error("グループ画像のクリーンアップに失敗しました", err);
        });
      }
    } finally {
      setLeavingGroupBusy(false);
    }
  }, [leavingGroupId, leavingGroupBusy, selectedGroupId, supabase]);

  // グループの右クリックメニューは、開いている間だけ外側クリック/スクロール
  // で閉じるようにする。
  useEffect(() => {
    if (!groupContextMenu) return;
    const close = () => setGroupContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [groupContextMenu]);

  // 添付中の画像を1件、idを指定して取り消す。プレビュー用のオブジェクトURLは
  // 明示的に解放しないとリークするため、必ずこの関数経由でクリアする。
  const cancelDmPendingImage = useCallback((id: string) => {
    setDmPendingImages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  // 添付中の画像をすべて取り消す(相手切り替え時・送信成功時に使う)。
  const cancelAllDmPendingImages = useCallback(() => {
    setDmPendingImages((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return [];
    });
  }, []);

  // 画像ボタン/ドラッグ&ドロップ/クリップボード貼り付けのいずれからも
  // 呼ばれる共通の添付処理。この時点ではアップロードは行わず、
  // バリデーションと当日の上限事前確認(既に溜まっている枚数も含める。
  // 最終判定は送信時のサーバー側で行う)だけ済ませ、送信前プレビューに
  // 追加する。複数ファイルを渡した場合、上限に達した時点で以降は
  // 追加せずエラー表示する。実際のアップロード・圧縮はsendDmMessageが
  // 送信操作のタイミングでまとめて行う。
  const stageDmImages = useCallback(
    async (files: File[]) => {
      if (dmImageUploading || files.length === 0) return;

      const [{ data: currentCount }, { data: bytesUsed }] = await Promise.all([
        supabase.rpc("get_daily_image_upload_count"),
        supabase.rpc("get_daily_image_bytes_used"),
      ]);
      // 1日の合計サイズ上限に既に達している場合は、添付前にここで止める
      // (圧縮後のサイズは選択時点では分からないため、これ以降の個々の
      // ファイルサイズによる事前判定はできない。すり抜け防止の本体は
      // サーバー側のcompress-imageルート)。
      if ((bytesUsed ?? 0) >= dailyImageBytesLimit) {
        setDmError(t("chat.imageByteLimitReached"));
        return;
      }
      // 1日のアップロード上限はDM・グループ共通(ユーザー単位)のため、
      // 両方の添付中件数を差し引く。
      let remaining =
        DAILY_IMAGE_UPLOAD_LIMIT -
        (currentCount ?? 0) -
        dmPendingImages.length -
        groupPendingImages.length;

      setDmError(null);
      // 画像を添付した時点で編集モードは抜ける(「更新」ボタンに送信操作が
      // 奪われ、添付画像がいつまでも送信されない状態になるのを避けるため)。
      if (dmEditingMessageId) {
        setDmEditingMessageId(null);
        setDmInput("");
      }

      const staged: DmPendingImage[] = [];
      for (const file of files) {
        const validationError = validateChatImageFile(file);
        if (validationError) {
          setDmError(validationError);
          break;
        }
        if (remaining <= 0) {
          setDmError(t("chat.imageUploadLimitReached", { limit: String(DAILY_IMAGE_UPLOAD_LIMIT) }));
          break;
        }
        const previewUrl = URL.createObjectURL(file);
        const dims = await new Promise<
          { width: number; height: number } | null
        >((resolve) => {
          const img = new window.Image();
          img.onload = () =>
            resolve({ width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => resolve(null);
          img.src = previewUrl;
        });
        staged.push({
          id: crypto.randomUUID(),
          file,
          previewUrl,
          width: dims?.width,
          height: dims?.height,
        });
        remaining -= 1;
      }

      if (staged.length > 0) {
        setDmPendingImages((prev) => [...prev, ...staged]);
      }
    },
    [
      dmImageUploading,
      dmPendingImages.length,
      groupPendingImages.length,
      dmEditingMessageId,
      dailyImageBytesLimit,
      supabase,
    ],
  );

  const cancelGroupPendingImage = useCallback((id: string) => {
    setGroupPendingImages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  const cancelAllGroupPendingImages = useCallback(() => {
    setGroupPendingImages((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return [];
    });
  }, []);

  // グループチャット版の添付処理(stageDmImagesと同じ考え方。1日の上限は
  // DM・グループ共通のため、両方の添付中件数を差し引いて判定する)。
  const stageGroupImages = useCallback(
    async (files: File[]) => {
      if (groupImageUploading || files.length === 0) return;

      const [{ data: currentCount }, { data: bytesUsed }] = await Promise.all([
        supabase.rpc("get_daily_image_upload_count"),
        supabase.rpc("get_daily_image_bytes_used"),
      ]);
      if ((bytesUsed ?? 0) >= dailyImageBytesLimit) {
        setGroupError(t("chat.imageByteLimitReached"));
        return;
      }
      let remaining =
        DAILY_IMAGE_UPLOAD_LIMIT -
        (currentCount ?? 0) -
        dmPendingImages.length -
        groupPendingImages.length;

      setGroupError(null);

      const staged: DmPendingImage[] = [];
      for (const file of files) {
        const validationError = validateChatImageFile(file);
        if (validationError) {
          setGroupError(validationError);
          break;
        }
        if (remaining <= 0) {
          setGroupError(t("chat.imageUploadLimitReached", { limit: String(DAILY_IMAGE_UPLOAD_LIMIT) }));
          break;
        }
        const previewUrl = URL.createObjectURL(file);
        const dims = await new Promise<
          { width: number; height: number } | null
        >((resolve) => {
          const img = new window.Image();
          img.onload = () =>
            resolve({ width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => resolve(null);
          img.src = previewUrl;
        });
        staged.push({
          id: crypto.randomUUID(),
          file,
          previewUrl,
          width: dims?.width,
          height: dims?.height,
        });
        remaining -= 1;
      }

      if (staged.length > 0) {
        setGroupPendingImages((prev) => [...prev, ...staged]);
      }
    },
    [
      groupImageUploading,
      dmPendingImages.length,
      groupPendingImages.length,
      dailyImageBytesLimit,
      supabase,
    ],
  );

  // 相手を切り替えたら、添付中の画像は宛先違いの誤送信を避けるため破棄する。
  useEffect(() => {
    cancelAllDmPendingImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPeerUserId]);

  // グループを切り替えたら同様に破棄する。
  useEffect(() => {
    cancelAllGroupPendingImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroupId]);

  // グループメッセージへの絵文字リアクション選択。DMのhandleDmReaction
  // Selectと同じ「同じ絵文字なら取り消し・別の絵文字なら上書き」の
  // ロジックだが、グループのメッセージ読み書きは(グループRLSがアカウント
  // 所属を問わないため)viewOnlyかどうかで経路を分ける必要が無い点が
  // DM向けと異なる(9f-3bのコメント、および[[handleDmReactionSelect]]と
  // 同じ考え方)。
  const handleGroupReactionSelect = useCallback(
    async (m: GroupMessage, emoji: string) => {
      const groupId = selectedGroupId;
      const myUserId = authUserIdRef.current;
      if (!groupId || !myUserId) return;
      const previousEmoji =
        m.reactions.find((r) => r.userId === myUserId)?.emoji ?? null;
      const removing = previousEmoji === emoji;
      const nextEmoji = removing ? null : emoji;

      const applyLocally = (targetEmoji: string | null) => {
        setGroupThreads((prev) => ({
          ...prev,
          [groupId]: (prev[groupId] ?? []).map((msg) =>
            msg.id !== m.id
              ? msg
              : {
                  ...msg,
                  reactions: targetEmoji
                    ? [
                        ...msg.reactions.filter((r) => r.userId !== myUserId),
                        { userId: myUserId, emoji: targetEmoji },
                      ]
                    : msg.reactions.filter((r) => r.userId !== myUserId),
                },
          ),
        }));
      };
      applyLocally(nextEmoji);
      setGroupMessageContextMenu(null);

      const { error } = removing
        ? await supabase
            .from("chat_message_reactions")
            .delete()
            .eq("message_id", m.id)
            .eq("user_id", myUserId)
        : await supabase
            .from("chat_message_reactions")
            .upsert(
              { message_id: m.id, user_id: myUserId, emoji },
              { onConflict: "message_id,user_id" },
            );

      if (error) {
        // eslint-disable-next-line no-console
        console.error("リアクションの更新に失敗しました", error);
        applyLocally(previousEmoji);
        setGroupError(t("chat.reactionUpdateFailed"));
        return;
      }

      channelRef.current?.httpSend("group-reaction", {
        originId: selfId.current,
        messageId: m.id,
        groupId,
        reactorUserId: myUserId,
        emoji: nextEmoji,
      });
    },
    [selectedGroupId, supabase],
  );

  // 入力欄の高さをテキスト量に合わせて自動調整する(複数行になっても
  // 全体が見えるように)。最大高さは超えたらテキストエリア自体の
  // スクロールに任せる。
  const autoResizeGroupInput = useCallback(() => {
    const el = groupInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, []);

  useEffect(() => {
    autoResizeGroupInput();
  }, [groupInput, autoResizeGroupInput]);

  // DM入力欄も2026-09に複数行(shift+Enter/alt+Enterで改行)対応の
  // <textarea>へ変更したため、同じ自動リサイズが必要。
  const autoResizeDmInput = useCallback(() => {
    const el = dmInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, []);

  useEffect(() => {
    autoResizeDmInput();
  }, [dmInput, autoResizeDmInput]);

  // 入力欄の内容が変わるたびに、カーソル直前が「(先頭or空白)+@+空白を
  // 含まない文字列」になっていないか調べ、なっていれば@メンション候補
  // ポップアップの状態(どこからの「@」か・現在の絞り込み文字列)を
  // セットする。
  const handleGroupInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = e.target.value;
      setGroupInput(value);
      const cursor = e.target.selectionStart ?? value.length;
      const beforeCursor = value.slice(0, cursor);
      const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCursor);
      if (match) {
        setGroupMentionQuery({
          start: beforeCursor.lastIndexOf("@"),
          query: match[1],
        });
      } else {
        setGroupMentionQuery(null);
      }
    },
    [],
  );

  // @メンション候補ポップアップに出す一覧。「全員」を常に先頭に置き、
  // 絞り込み文字列(@の後に続けて打った文字)で表示名を前方一致以外も
  // 含めた部分一致でフィルタする。
  const groupMentionCandidates = groupMentionQuery
    ? [
        { key: "__everyone__", label: "全員" },
        ...groupMembers.map((m) => ({ key: m.userId, label: m.displayName })),
      ].filter((c) =>
        c.label.toLowerCase().includes(groupMentionQuery.query.toLowerCase()),
      )
    : [];

  // 候補を選択:カーソル直前の「@絞り込み文字列」部分を「@表示名 」で
  // 置き換え、カーソルをその直後へ戻す。
  const selectGroupMentionCandidate = useCallback(
    (label: string) => {
      if (!groupMentionQuery) return;
      const el = groupInputRef.current;
      const cursor = el?.selectionStart ?? groupInput.length;
      const before = groupInput.slice(0, groupMentionQuery.start);
      const after = groupInput.slice(cursor);
      const inserted = `@${label} `;
      const next = before + inserted + after;
      setGroupInput(next);
      setGroupMentionQuery(null);
      const nextCursor = before.length + inserted.length;
      requestAnimationFrame(() => {
        const target = groupInputRef.current;
        if (!target) return;
        target.focus();
        target.setSelectionRange(nextCursor, nextCursor);
        autoResizeGroupInput();
      });
    },
    [groupMentionQuery, groupInput, autoResizeGroupInput],
  );

  // DM入力欄の「@」候補ポップアップ(2026-09追加)。handleGroupInputChange
  // と全く同じ判定ロジック(直前が「(先頭or空白)+@+空白を含まない文字列」
  // かどうか)を適用する。
  const handleDmInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = e.target.value;
      setDmInput(value);
      const cursor = e.target.selectionStart ?? value.length;
      const beforeCursor = value.slice(0, cursor);
      const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCursor);
      if (match) {
        setDmMentionQuery({
          start: beforeCursor.lastIndexOf("@"),
          query: match[1],
        });
      } else {
        setDmMentionQuery(null);
      }
    },
    [],
  );

  // 候補選択(selectGroupMentionCandidateと同じ考え方。DMは相手が1人だけ
  // なので、常にその相手の表示名が挿入される)。
  const selectDmMentionCandidate = useCallback(
    (label: string) => {
      if (!dmMentionQuery) return;
      const el = dmInputRef.current;
      const cursor = el?.selectionStart ?? dmInput.length;
      const before = dmInput.slice(0, dmMentionQuery.start);
      const after = dmInput.slice(cursor);
      const inserted = `@${label} `;
      const next = before + inserted + after;
      setDmInput(next);
      setDmMentionQuery(null);
      const nextCursor = before.length + inserted.length;
      requestAnimationFrame(() => {
        const target = dmInputRef.current;
        if (!target) return;
        target.focus();
        target.setSelectionRange(nextCursor, nextCursor);
        autoResizeDmInput();
      });
    },
    [dmMentionQuery, dmInput, autoResizeDmInput],
  );

  const sendGroupMessage = useCallback(async () => {
    const text = groupInput.trim();
    const pending = groupPendingImages;
    if (
      (!text && pending.length === 0) ||
      groupSending ||
      groupImageUploading
    ) {
      return;
    }

    setGroupInput("");
    setGroupMentionQuery(null);
    setGroupError(null);

    // 複数画像は、chat_messagesのスキーマ上1メッセージにつき画像は1枚のため、
    // 1枚ずつ順番にメッセージとして送る(sendDmMessageと同じ考え方)。
    const imagePaths: string[] = [];
    const thumbnailPaths: (string | null)[] = [];
    if (pending.length > 0) {
      const myUserId = authUserIdRef.current;
      if (!myUserId) return;
      setGroupImageUploading(true);
      try {
        for (let i = 0; i < pending.length; i++) {
          const p = pending[i];
          setGroupUploadProgress({
            index: i,
            total: pending.length,
            percent: 0,
            phase: "uploading",
          });
          const rawPath = await uploadRawChatImageWithProgress(
            p.file,
            myUserId,
            (percent) =>
              setGroupUploadProgress({
                index: i,
                total: pending.length,
                percent,
                phase: "uploading",
              }),
          );
          setGroupUploadProgress({
            index: i,
            total: pending.length,
            percent: 0,
            phase: "compressing",
          });
          // 圧縮(サーバーへの問い合わせ)中は実際の進捗が取得できないため、
          // 95%には届かない程度に少しずつ進める疑似プログレス。応答が
          // 来たら(成功・失敗問わず)finallyで必ず止める。
          if (groupCompressTimerRef.current) {
            clearInterval(groupCompressTimerRef.current);
          }
          groupCompressTimerRef.current = setInterval(() => {
            setGroupUploadProgress((prev) =>
              prev && prev.phase === "compressing"
                ? { ...prev, percent: prev.percent + (95 - prev.percent) * 0.08 }
                : prev,
            );
          }, 200);
          let res: Response;
          try {
            res = await fetch("/api/chat/compress-image", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                rawPath,
                roomId,
              }),
            });
          } finally {
            if (groupCompressTimerRef.current) {
              clearInterval(groupCompressTimerRef.current);
              groupCompressTimerRef.current = null;
            }
          }
          const json = await res.json();
          if (!res.ok) {
            setGroupError(json.error ?? t("chat.imageUploadFailed"));
            setGroupInput(text);
            return;
          }
          imagePaths.push(json.imagePath as string);
          thumbnailPaths.push((json.thumbnailPath as string | null) ?? null);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("画像添付メッセージの送信に失敗しました", err);
        setGroupError(
          t("chat.imageUploadFailedRetry"),
        );
        setGroupInput(text);
        return;
      } finally {
        setGroupImageUploading(false);
        setGroupUploadProgress(null);
      }
    }

    if (imagePaths.length === 0) {
      const ok = await postGroupMessage(text, null);
      if (!ok) setGroupInput(text);
      return;
    }

    let allOk = true;
    for (let i = 0; i < imagePaths.length; i++) {
      const isLast = i === imagePaths.length - 1;
      const ok = await postGroupMessage(
        isLast ? text : "",
        imagePaths[i],
        thumbnailPaths[i],
      );
      if (!ok) {
        allOk = false;
        break;
      }
    }
    if (allOk) {
      cancelAllGroupPendingImages();
    } else {
      setGroupInput(text);
    }
  }, [
    groupInput,
    groupPendingImages,
    groupSending,
    groupImageUploading,
    postGroupMessage,
    roomId,
    cancelAllGroupPendingImages,
  ]);

  const sendDmMessage = useCallback(async () => {
    const trimmed = dmInput.trim();
    const pending = dmPendingImages;
    if ((!trimmed && pending.length === 0) || dmSending || dmImageUploading) {
      return;
    }

    setDmInput("");
    setDmError(null);

    // 複数画像は、chat_messagesのスキーマ上1メッセージにつき画像は1枚のため、
    // 1枚ずつ順番にメッセージとして送る(=見た目には連続した吹き出しが
    // まとめて届く形になる。1つの吹き出しに複数画像を並べる形にはしていない)。
    // キャプション(入力欄のテキスト)は最後の画像のメッセージに付与する。
    const imagePaths: string[] = [];
    const thumbnailPaths: (string | null)[] = [];
    if (pending.length > 0) {
      const myUserId = authUserIdRef.current;
      if (!myUserId) return;
      setDmImageUploading(true);
      try {
        for (let i = 0; i < pending.length; i++) {
          const p = pending[i];
          setDmUploadProgress({
            index: i,
            total: pending.length,
            percent: 0,
            phase: "uploading",
          });
          const rawPath = await uploadRawChatImageWithProgress(
            p.file,
            myUserId,
            (percent) =>
              setDmUploadProgress({
                index: i,
                total: pending.length,
                percent,
                phase: "uploading",
              }),
          );
          setDmUploadProgress({
            index: i,
            total: pending.length,
            percent: 0,
            phase: "compressing",
          });
          // 圧縮(サーバーへの問い合わせ)中は実際の進捗が取得できないため、
          // 95%には届かない程度に少しずつ進める疑似プログレス。応答が
          // 来たら(成功・失敗問わず)finallyで必ず止める。
          if (dmCompressTimerRef.current) {
            clearInterval(dmCompressTimerRef.current);
          }
          dmCompressTimerRef.current = setInterval(() => {
            setDmUploadProgress((prev) =>
              prev && prev.phase === "compressing"
                ? { ...prev, percent: prev.percent + (95 - prev.percent) * 0.08 }
                : prev,
            );
          }, 200);
          let res: Response;
          try {
            res = await fetch("/api/chat/compress-image", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                rawPath,
                roomId,
              }),
            });
          } finally {
            if (dmCompressTimerRef.current) {
              clearInterval(dmCompressTimerRef.current);
              dmCompressTimerRef.current = null;
            }
          }
          const json = await res.json();
          if (!res.ok) {
            setDmError(json.error ?? t("chat.imageUploadFailed"));
            setDmInput(trimmed);
            return;
          }
          imagePaths.push(json.imagePath as string);
          thumbnailPaths.push((json.thumbnailPath as string | null) ?? null);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("画像添付メッセージの送信に失敗しました", err);
        setDmError(t("chat.imageUploadFailedRetry"));
        setDmInput(trimmed);
        return;
      } finally {
        setDmImageUploading(false);
        setDmUploadProgress(null);
      }
    }

    if (imagePaths.length === 0) {
      const ok = await postDmMessage(trimmed, null);
      if (!ok) setDmInput(trimmed);
      return;
    }

    let allOk = true;
    for (let i = 0; i < imagePaths.length; i++) {
      const isLast = i === imagePaths.length - 1;
      const ok = await postDmMessage(
        isLast ? trimmed : "",
        imagePaths[i],
        thumbnailPaths[i],
      );
      if (!ok) {
        allOk = false;
        break;
      }
    }
    if (allOk) {
      cancelAllDmPendingImages();
    } else {
      setDmInput(trimmed);
    }
  }, [
    dmInput,
    dmPendingImages,
    dmSending,
    dmImageUploading,
    postDmMessage,
    roomId,
    cancelAllDmPendingImages,
    cancelDmPendingImage,
  ]);

  // 画像を保存(ダウンロード)する。Content-Dispositionによる強制ダウンロード
  // 付きの署名付きURLをその場で発行し直す(表示用URLとは別発行にすることで、
  // 通常表示時にダウンロードダイアログが出てしまうのを避ける)。
  // DM・グループどちらのライトボックスからも使う(グループ画像はアカウント
  // 所属を問わないRLSのため、roomId/peerUserIdの付与はDMの場合のみでよい)。
  const downloadDmLightboxImage = useCallback(async () => {
    if (!dmLightbox?.messageId || (!selectedPeerUserId && !selectedGroupId)) {
      return;
    }
    setDmLightboxDownloading(true);
    try {
      const params = new URLSearchParams({
        messageId: dmLightbox.messageId,
        download: "1",
      });
      if (isMemberEntry && selectedPeerUserId) {
        // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
        params.set("roomId", roomId);
        params.set("peerUserId", selectedPeerUserId);
      }
      const res = await fetch(`/api/chat/image-url?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? t("chat.imageSaveFailed"));
      window.location.href = json.url;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("画像の保存に失敗しました", err);
      setDmError(t("chat.imageSaveFailedRetry"));
    } finally {
      setDmLightboxDownloading(false);
    }
  }, [
    dmLightbox,
    roomId,
    selectedPeerUserId,
    selectedGroupId,
    isMemberEntry,
  ]);

  // サムネイル方式の導入に伴い、吹き出し表示(dmImageUrls)には常に
  // サムネイル(variant=thumbnail)のURLが入っている。拡大表示では元画像を
  // 見せたいため、クリック時点でまずサムネイルを仮表示しつつ、裏で
  // variant=full(元画像)の署名付きURLを取得して差し替える。DM・グループ
  // どちらの吹き出しからも使う(パラメータの付与条件はdownloadDmLightbox
  // Imageと同じ)。
  const openImageLightbox = useCallback(
    async (messageId: string, thumbnailUrl: string) => {
      setDmLightbox({ messageId, url: thumbnailUrl, loadingFull: true });
      try {
        const params = new URLSearchParams({ messageId, variant: "full" });
        if (isMemberEntry && selectedPeerUserId) {
          // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          params.set("roomId", roomId);
          params.set("peerUserId", selectedPeerUserId);
        }
        const res = await fetch(`/api/chat/image-url?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? t("chat.imageLoadFailed"));
        setDmLightbox((prev) =>
          prev && prev.messageId === messageId
            ? { messageId, url: json.url as string, loadingFull: false }
            : prev,
        );
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("拡大画像の取得に失敗しました", messageId, err);
        // サムネイルの仮表示はそのまま残し、読み込み中表示だけ解除する
        // (元画像が取れなくても、サムネイルは見えている状態を保つ)。
        setDmLightbox((prev) =>
          prev && prev.messageId === messageId
            ? { ...prev, loadingFull: false }
            : prev,
        );
      }
    },
    [roomId, selectedPeerUserId, isMemberEntry],
  );

  // 添付画像の署名付きURLを取得する(未取得・未失敗のもののみ)。
  // スレッドを開いた/更新された際にまとめて呼ぶ。失敗した場合は
  // dmImageLoadFailedに記録し、以後は自動リトライしない(理由不明の
  // 恒久的な失敗を毎レンダー無限リトライしないため)。ユーザーが
  // 「タップして再試行」を押した場合はretryDmImageUrl経由で
  // dmImageLoadFailedから外れ、この effect が再度対象に含める。
  useEffect(() => {
    if (!selectedPeerUserId) return;
    const thread = dmThreads[selectedPeerUserId] ?? [];
    const targets = thread.filter(
      (m) => m.imagePath && !dmImageUrls[m.id] && !dmImageLoadFailed[m.id],
    );
    if (targets.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        targets.map(async (m) => {
          const params = new URLSearchParams({
            messageId: m.id,
            variant: "thumbnail",
          });
          if (isMemberEntry) {
            // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
            params.set("roomId", roomId);
            params.set("peerUserId", selectedPeerUserId);
          }
          try {
            const res = await fetch(`/api/chat/image-url?${params.toString()}`);
            const json = await res.json();
            if (!res.ok) {
              // eslint-disable-next-line no-console
              console.error(
                "添付画像URLの取得に失敗しました",
                m.id,
                res.status,
                json,
              );
              return { id: m.id, ok: false as const };
            }
            return { id: m.id, ok: true as const, url: json.url as string };
          } catch (err) {
            // eslint-disable-next-line no-console
            console.error("添付画像URLの取得に失敗しました", m.id, err);
            return { id: m.id, ok: false as const };
          }
        }),
      );
      if (cancelled) return;
      const succeeded = results.filter(
        (r): r is { id: string; ok: true; url: string } => r.ok,
      );
      const failed = results.filter((r) => !r.ok);
      if (succeeded.length > 0) {
        setDmImageUrls((prev) => ({
          ...prev,
          ...Object.fromEntries(succeeded.map((r) => [r.id, r.url])),
        }));
      }
      if (failed.length > 0) {
        setDmImageLoadFailed((prev) => ({
          ...prev,
          ...Object.fromEntries(failed.map((r) => [r.id, true as const])),
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    selectedPeerUserId,
    dmThreads,
    dmImageUrls,
    dmImageLoadFailed,
    roomId,
    isMemberEntry,
  ]);

  // グループチャット版の署名付きURL取得(上のDM版と同じ考え方)。
  // chat_messagesのグループ向けSELECT RLSはアカウント所属を問わないため、
  // viewOnlyでも通常のmessageIdだけで取得できる(roomId/inviteTokenの
  // 付与は不要)。dmImageUrls/dmImageLoadFailedはメッセージID単位の
  // キャッシュのためDMと共用する。
  useEffect(() => {
    if (!selectedGroupId) return;
    const thread = groupThreads[selectedGroupId] ?? [];
    const targets = thread.filter(
      (m) => m.imagePath && !dmImageUrls[m.id] && !dmImageLoadFailed[m.id],
    );
    if (targets.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        targets.map(async (m) => {
          const params = new URLSearchParams({
            messageId: m.id,
            variant: "thumbnail",
          });
          try {
            const res = await fetch(`/api/chat/image-url?${params.toString()}`);
            const json = await res.json();
            if (!res.ok) {
              // eslint-disable-next-line no-console
              console.error(
                "添付画像URLの取得に失敗しました",
                m.id,
                res.status,
                json,
              );
              return { id: m.id, ok: false as const };
            }
            return { id: m.id, ok: true as const, url: json.url as string };
          } catch (err) {
            // eslint-disable-next-line no-console
            console.error("添付画像URLの取得に失敗しました", m.id, err);
            return { id: m.id, ok: false as const };
          }
        }),
      );
      if (cancelled) return;
      const succeeded = results.filter(
        (r): r is { id: string; ok: true; url: string } => r.ok,
      );
      const failed = results.filter((r) => !r.ok);
      if (succeeded.length > 0) {
        setDmImageUrls((prev) => ({
          ...prev,
          ...Object.fromEntries(succeeded.map((r) => [r.id, r.url])),
        }));
      }
      if (failed.length > 0) {
        setDmImageLoadFailed((prev) => ({
          ...prev,
          ...Object.fromEntries(failed.map((r) => [r.id, true as const])),
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedGroupId, groupThreads, dmImageUrls, dmImageLoadFailed]);

  // 画像の読み込みに失敗した状態(署名付きURL取得失敗、または実際の
  // <img>読み込み失敗)を解除して再試行させる。
  const retryDmImageUrl = useCallback((messageId: string) => {
    setDmImageLoadFailed((prev) => {
      if (!prev[messageId]) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    setDmImageUrls((prev) => {
      if (!prev[messageId]) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    setDmImageLoaded((prev) => {
      if (!prev[messageId]) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
  }, []);

  // 編集モードに入る:メニューの「編集」から呼ばれ、入力欄に文面を読み込む。
  const startEditDmMessage = useCallback((m: DmMessage) => {
    setDmEditingMessageId(m.id);
    setDmInput(m.message);
    setDmError(null);
  }, []);

  const cancelEditDmMessage = useCallback(() => {
    setDmEditingMessageId(null);
    setDmInput("");
  }, []);

  // 編集中のメッセージを更新する(自分の送信分のみ)。
  const updateDmMessage = useCallback(async () => {
    const trimmed = dmInput.trim();
    const messageId = dmEditingMessageId;
    const peerUserId = selectedPeerUserId;
    const myUserId = authUserIdRef.current;
    if (!trimmed || !messageId || !peerUserId || !myUserId || dmSending) {
      return;
    }
    setDmSending(true);
    try {
      const editedAt = new Date().toISOString();
      const { error } = isMemberEntry
        ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          await supabase.rpc("edit_chat_message_as_member", {
            p_message_id: messageId,
            p_new_message: trimmed,
            p_edited_at: editedAt,
          })
        : await supabase
            .from("chat_messages")
            .update({ message: trimmed, edited_at: editedAt })
            .eq("id", messageId)
            .eq("sender_user_id", myUserId);
      if (error) {
        // eslint-disable-next-line no-console
        console.error("メッセージの編集に失敗しました", error);
        setDmError(t("chat.editFailedRetry"));
        return;
      }
      setDmThreads((prev) => ({
        ...prev,
        [peerUserId]: (prev[peerUserId] ?? []).map((m) =>
          m.id === messageId ? { ...m, message: trimmed, editedAt } : m,
        ),
      }));
      channelRef.current?.httpSend("dm-edit", {
        id: messageId,
        originId: selfId.current,
        senderUserId: myUserId,
        recipientUserId: peerUserId,
        message: trimmed,
        editedAt,
      });
      setDmEditingMessageId(null);
      setDmInput("");
    } finally {
      setDmSending(false);
    }
  }, [
    dmInput,
    dmEditingMessageId,
    dmSending,
    selectedPeerUserId,
    supabase,
    isMemberEntry,
  ]);

  // メッセージを削除する(論理削除。自分の送信分のみ)。確認ダイアログは
  // 呼び出し元(メニューのonClick)で表示する。
  const deleteDmMessage = useCallback(
    async (m: DmMessage) => {
      const peerUserId = selectedPeerUserId;
      const myUserId = authUserIdRef.current;
      if (!peerUserId || !myUserId) return;
      const deletedAt = new Date().toISOString();
      const { error } = isMemberEntry
        ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          await supabase.rpc("delete_chat_message_as_member", {
            p_message_id: m.id,
            p_deleted_at: deletedAt,
          })
        : await supabase
            .from("chat_messages")
            .update({ message: "", deleted_at: deletedAt })
            .eq("id", m.id)
            .eq("sender_user_id", myUserId);
      if (error) {
        // eslint-disable-next-line no-console
        console.error("メッセージの削除に失敗しました", error);
        setDmError(t("chat.deleteFailedRetry"));
        return;
      }
      // 画像添付メッセージの場合、保管期間を待たず即座に実ファイル
      // (画像・サムネイル)も削除する。自分がアップロードした画像
      // ("chat-images: delete own"ポリシーの対象パス)のみ削除できるため、
      // 削除に失敗しても致命的ではない(最終的には保管期間経過時の
      // 一括削除でも消える)。
      const pathsToRemove = [m.imagePath, m.thumbnailPath].filter(
        (p): p is string => !!p,
      );
      if (pathsToRemove.length > 0) {
        const { error: storageError } = await supabase.storage
          .from("chat-images")
          .remove(pathsToRemove);
        if (storageError) {
          // eslint-disable-next-line no-console
          console.error("添付画像の削除に失敗しました", storageError);
        }
      }
      setDmThreads((prev) => ({
        ...prev,
        [peerUserId]: (prev[peerUserId] ?? []).filter(
          (msg) => msg.id !== m.id,
        ),
      }));
      channelRef.current?.httpSend("dm-delete", {
        id: m.id,
        originId: selfId.current,
        senderUserId: myUserId,
        recipientUserId: peerUserId,
        deletedAt,
      });
      if (dmEditingMessageId === m.id) {
        setDmEditingMessageId(null);
        setDmInput("");
      }
    },
    [selectedPeerUserId, supabase, isMemberEntry, dmEditingMessageId],
  );

  // DMメッセージへの絵文字リアクション選択(ホバーバー/長押しメニュー
  // 共通)。同じ絵文字を選び直した場合は取り消し、別の絵文字なら
  // 上書きする(1人1トークにつき1リアクションまで)。楽観的に即座へ
  // 反映し、失敗時は元の状態へ戻す。
  const handleDmReactionSelect = useCallback(
    async (m: DmMessage, emoji: string) => {
      const peerUserId = selectedPeerUserId;
      const myUserId = authUserIdRef.current;
      if (!peerUserId || !myUserId) return;
      const previousEmoji =
        m.reactions.find((r) => r.userId === myUserId)?.emoji ?? null;
      const removing = previousEmoji === emoji;
      const nextEmoji = removing ? null : emoji;

      const applyLocally = (targetEmoji: string | null) => {
        setDmThreads((prev) => ({
          ...prev,
          [peerUserId]: (prev[peerUserId] ?? []).map((msg) =>
            msg.id !== m.id
              ? msg
              : {
                  ...msg,
                  reactions: targetEmoji
                    ? [
                        ...msg.reactions.filter((r) => r.userId !== myUserId),
                        { userId: myUserId, emoji: targetEmoji },
                      ]
                    : msg.reactions.filter((r) => r.userId !== myUserId),
                },
          ),
        }));
      };
      applyLocally(nextEmoji);
      setDmContextMenu(null);

      const { error } = isMemberEntry
        ? // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
          removing
          ? await supabase.rpc("remove_chat_message_reaction_as_member", {
              p_message_id: m.id,
            })
          : await supabase.rpc("set_chat_message_reaction_as_member", {
              p_message_id: m.id,
              p_emoji: emoji,
            })
        : removing
          ? await supabase
              .from("chat_message_reactions")
              .delete()
              .eq("message_id", m.id)
              .eq("user_id", myUserId)
          : await supabase
              .from("chat_message_reactions")
              .upsert(
                { message_id: m.id, user_id: myUserId, emoji },
                { onConflict: "message_id,user_id" },
              );

      if (error) {
        // eslint-disable-next-line no-console
        console.error("リアクションの更新に失敗しました", error);
        applyLocally(previousEmoji);
        setDmError(t("chat.reactionUpdateFailed"));
        return;
      }

      channelRef.current?.httpSend("dm-reaction", {
        originId: selfId.current,
        messageId: m.id,
        reactorUserId: myUserId,
        recipientUserId: peerUserId,
        emoji: nextEmoji,
      });
    },
    [selectedPeerUserId, supabase, isMemberEntry],
  );

  // 指定テキストをクリップボードへコピーする。コピー後は選択範囲の
  // ハイライトが残り続けないよう解除する。
  const copyDmText = useCallback((text: string) => {
    if (!text) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        window.getSelection()?.removeAllRanges();
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.error("クリップボードへのコピーに失敗しました", err);
      });
  }, []);

  const closeDmCopyUi = useCallback(() => {
    setDmContextMenu(null);
    setDmSelectionModeMessageId(null);
  }, []);

  const clearDmLongPressTimer = useCallback(() => {
    if (dmLongPressTimerRef.current !== null) {
      window.clearTimeout(dmLongPressTimerRef.current);
      dmLongPressTimerRef.current = null;
    }
  }, []);

  // 対象メッセージの「コピー・部分コピー」メニューを開く。sourceが"mouse"
  // (PC右クリック)の場合のみ、その場で既に選択されていたテキストを拾う
  // (スマホの長押しには「事前選択」という概念が無いため、常に""扱いにする)。
  const openDmContextMenu = useCallback(
    (message: DmMessage, source: "mouse" | "touch") => {
      const sel = window.getSelection();
      const bubbleEl = dmBubbleRefs.current[message.id];
      const selectedText =
        source === "mouse" &&
        sel &&
        !sel.isCollapsed &&
        bubbleEl &&
        sel.anchorNode &&
        bubbleEl.contains(sel.anchorNode)
          ? sel.toString()
          : "";
      if (source === "touch") {
        // 長押しでブラウザが自動的に開始した単語選択などが、独自メニューの
        // 裏に中途半端に残らないようクリアしておく。
        sel?.removeAllRanges();
      }
      setDmContextMenu({ message, selectedText, source });
    },
    [],
  );

  // タッチ由来の操作が進行中かどうか(contextmenuイベントが本物の右クリック
  // なのか、Android等が長押しで自動発火させたものなのかを区別するために使う)。
  const dmTouchActiveRef = useRef(false);

  const handleDmContextMenu = useCallback(
    (e: React.MouseEvent, m: DmMessage) => {
      // 部分コピー中(選択ハンドルをドラッグして範囲調整している間)は
      // 何もしない。コピー自体はOS標準のポップアップ(コピー/調べる等)
      // に任せるため、独自メニューを開いたりpreventDefaultしたりせず、
      // ブラウザ標準の挙動をそのまま通す。
      if (dmSelectionModeMessageId) return;
      // ブラウザ標準の右クリックメニュー/長押しメニューは常に抑止し、
      // 独自メニューに一本化する。
      e.preventDefault();
      const source = dmTouchActiveRef.current ? "touch" : "mouse";
      clearDmLongPressTimer();
      openDmContextMenu(m, source);
    },
    [openDmContextMenu, clearDmLongPressTimer, dmSelectionModeMessageId],
  );

  // iOS Safariはテキスト上の長押しでcontextmenuイベントが発火しないため、
  // touchstart/touchmove/touchendから自前で長押し(500ms・移動量10px以内)を
  // 検出する(Android等でcontextmenuも発火した場合は上のハンドラと二重に
  // 呼ばれ得るが、setDmContextMenuを上書きするだけなので実害は無い)。
  const handleDmTouchStart = useCallback(
    (e: React.TouchEvent, m: DmMessage) => {
      // 部分コピー中に選択ハンドルをつかむと、この<div>への通常の
      // touchstartとしても検知されてしまう。ここで長押しタイマーを
      // 新たに仕込むと、ハンドルをドラッグして微調整している最中でも
      // 500ms後にopenDmContextMenu(source: "touch")が発火し、選択範囲が
      // removeAllRanges()で消えて1文字単位の調整ができなくなってしまう
      // ため、選択モード中は長押し検出自体を行わない。
      if (dmSelectionModeMessageId) return;
      dmTouchActiveRef.current = true;
      const touch = e.touches[0];
      if (!touch) return;
      dmLongPressStartRef.current = { x: touch.clientX, y: touch.clientY };
      dmLongPressTimerRef.current = window.setTimeout(() => {
        dmLongPressTimerRef.current = null;
        openDmContextMenu(m, "touch");
      }, 500);
    },
    [openDmContextMenu, dmSelectionModeMessageId],
  );

  const handleDmTouchMove = useCallback((e: React.TouchEvent) => {
    const start = dmLongPressStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch || dmLongPressTimerRef.current === null) return;
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) {
      clearDmLongPressTimer();
    }
  }, [clearDmLongPressTimer]);

  const handleDmTouchEnd = useCallback(() => {
    clearDmLongPressTimer();
    // このタッチ操作の直後に発火しうるcontextmenuイベントを「タッチ由来」と
    // 判定できるよう、フラグを少し遅らせてから戻す。
    window.setTimeout(() => {
      dmTouchActiveRef.current = false;
    }, 100);
  }, [clearDmLongPressTimer]);

  const clearGroupLongPressTimer = useCallback(() => {
    if (groupLongPressTimerRef.current !== null) {
      window.clearTimeout(groupLongPressTimerRef.current);
      groupLongPressTimerRef.current = null;
    }
  }, []);

  // スマホでのグループ一覧項目の長押しで、PCの右クリックと同じメニュー
  // (名前変更/退出)を開く。
  const handleGroupTouchStart = useCallback(
    (e: React.TouchEvent, groupId: string) => {
      const touch = e.touches[0];
      if (!touch) return;
      groupLongPressStartRef.current = { x: touch.clientX, y: touch.clientY };
      groupLongPressTimerRef.current = window.setTimeout(() => {
        groupLongPressTimerRef.current = null;
        groupLongPressFiredRef.current = true;
        setGroupContextMenu({ groupId, x: touch.clientX, y: touch.clientY });
      }, 500);
    },
    [],
  );

  const handleGroupTouchMove = useCallback(
    (e: React.TouchEvent) => {
      const start = groupLongPressStartRef.current;
      const touch = e.touches[0];
      if (!start || !touch || groupLongPressTimerRef.current === null) return;
      if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) {
        clearGroupLongPressTimer();
      }
    },
    [clearGroupLongPressTimer],
  );

  const handleGroupTouchEnd = useCallback(() => {
    clearGroupLongPressTimer();
  }, [clearGroupLongPressTimer]);

  // ---- グループメッセージの長押し(絵文字リアクション専用メニュー) ----
  // グループメッセージには元々コピー/編集/削除の右クリックメニューが
  // 無いため、DMのhandleDmTouchStart/handleDmContextMenuとは独立した
  // シンプルな実装にする(長押し500ms・移動量10px以内でキャンセルは同じ)。
  const clearGroupMessageLongPressTimer = useCallback(() => {
    if (groupMessageLongPressTimerRef.current !== null) {
      window.clearTimeout(groupMessageLongPressTimerRef.current);
      groupMessageLongPressTimerRef.current = null;
    }
  }, []);

  const handleGroupMessageContextMenu = useCallback(
    (e: React.MouseEvent, m: GroupMessage) => {
      e.preventDefault();
      clearGroupMessageLongPressTimer();
      setGroupMessageContextMenu({ message: m });
    },
    [clearGroupMessageLongPressTimer],
  );

  const handleGroupMessageTouchStart = useCallback(
    (e: React.TouchEvent, m: GroupMessage) => {
      const touch = e.touches[0];
      if (!touch) return;
      groupMessageLongPressStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
      };
      groupMessageLongPressTimerRef.current = window.setTimeout(() => {
        groupMessageLongPressTimerRef.current = null;
        setGroupMessageContextMenu({ message: m });
      }, 500);
    },
    [],
  );

  const handleGroupMessageTouchMove = useCallback((e: React.TouchEvent) => {
    const start = groupMessageLongPressStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch || groupMessageLongPressTimerRef.current === null) {
      return;
    }
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) {
      clearGroupMessageLongPressTimer();
    }
  }, [clearGroupMessageLongPressTimer]);

  const handleGroupMessageTouchEnd = useCallback(() => {
    clearGroupMessageLongPressTimer();
  }, [clearGroupMessageLongPressTimer]);

  const getGroupBubbleTopRight = useCallback((messageId: string) => {
    const bubbleEl = groupBubbleRefs.current[messageId];
    if (!bubbleEl) return null;
    const rect = bubbleEl.getBoundingClientRect();
    return { x: rect.right, y: rect.top };
  }, []);

  // 部分コピーモード:対象メッセージ全文を初期選択し、ユーザーがブラウザ
  // 標準の選択ハンドルでドラッグして範囲を1文字単位で調整できるようにする。
  // 「コピー」ボタンの位置は選択範囲を追わず、常にメッセージ吹き出し枠の
  // 右上に固定する(JSX側でdmBubbleRefsのrectから都度算出する)。
  useEffect(() => {
    if (!dmSelectionModeMessageId) return;
    const bubbleEl = dmBubbleRefs.current[dmSelectionModeMessageId];
    if (!bubbleEl) return;

    const range = document.createRange();
    range.selectNodeContents(bubbleEl);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    return () => {
      window.getSelection()?.removeAllRanges();
    };
  }, [dmSelectionModeMessageId]);

  // 部分コピーモード中は、ブラウザ標準の選択ハンドルから「コピー」が
  // 実行された(document上でcopyイベントが発火した)時点で選択モードを
  // 終了する。closeDmCopyUiでdmSelectionModeMessageIdがnullに戻ると、
  // 上のuseEffectのクリーンアップが走って選択ハイライトも消える。
  useEffect(() => {
    if (!dmSelectionModeMessageId) return;
    const onCopy = () => closeDmCopyUi();
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [dmSelectionModeMessageId, closeDmCopyUi]);

  // メニュー/部分コピーの「コピー」吹き出しを表示する位置(対象メッセージの
  // 吹き出し枠の右上)を算出する。dmBubbleRefsは本文<p>へのrefなので、
  // その親要素(吹き出し枠のdiv)のrectを使う。
  const getDmBubbleTopRight = useCallback((messageId: string) => {
    const bubbleEl = dmBubbleRefs.current[messageId]?.parentElement;
    if (!bubbleEl) return null;
    const rect = bubbleEl.getBoundingClientRect();
    return { x: rect.right, y: rect.top };
  }, []);

  // スレッド切り替え・Escapeキーでコピーメニュー/選択モード/編集中を閉じる。
  useEffect(() => {
    closeDmCopyUi();
    setDmEditingMessageId(null);
    setDmInput("");
  }, [selectedPeerUserId, closeDmCopyUi]);

  useEffect(() => {
    if (!dmContextMenu && !dmSelectionModeMessageId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDmCopyUi();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dmContextMenu, dmSelectionModeMessageId, closeDmCopyUi]);

  useEffect(() => {
    if (!groupMessageContextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setGroupMessageContextMenu(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [groupMessageContextMenu]);

  // 部分コピーモード中の「外側タップで閉じる」。dmContextMenu用の全画面
  // divと同じ見た目にすると、選択ハンドルへのタッチもそのdivに吸われて
  // しまい、ドラッグでの範囲調整ができなくなる(実際にそれが原因で
  // 1文字単位の選択ができない不具合が起きていた)。そのため要素を
  // 覆う透明divは使わず、documentのpointerdownを監視して対象メッセージの
  // 吹き出しの外側を押した時だけ閉じるようにする。
  useEffect(() => {
    if (!dmSelectionModeMessageId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      const bubbleEl =
        dmBubbleRefs.current[dmSelectionModeMessageId]?.parentElement;
      if (target && bubbleEl?.contains(target)) return;
      closeDmCopyUi();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [dmSelectionModeMessageId, closeDmCopyUi]);

  // ---- LiveKit接続(音声:Phase2、カメラ:Phase3、画面共有:Phase4)----
  // Room参加時のみToken発行APIを叩き、LiveKitのRoomに接続する。近接方式を
  // 維持するため autoSubscribe: false で接続し、実際の購読は下の
  // 「eligiblePeerIdsに応じて購読を切り替える」effectとTrackPublished
  // イベントで個別に制御する。
  useEffect(() => {
    if (!joined) return;
    let cancelled = false;
    // audioCaptureDefaults: WebRTC標準のノイズ抑制・エコーキャンセル・
    // 自動音量調整を有効にする。実はLiveKit SDK自体のデフォルト値も
    // 全てtrueなのでこの指定が無くても同じ挙動になるが、暗黙のSDK
    // デフォルトに頼らずコード上で明示しておく(将来のSDKバージョン
    // アップでデフォルト値が変わっても気づけるように)。
    const room = new LiveKitRoom({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        noiseSuppression: true,
        echoCancellation: true,
        autoGainControl: true,
      },
    });
    livekitRoomRef.current = room;

    const isManagedKind = (publication: RemoteTrackPublication) =>
      publication.kind === Track.Kind.Audio ||
      publication.source === Track.Source.Camera ||
      publication.source === Track.Source.ScreenShare;

    // Camera(ビデオ通話)は近接判定(eligiblePeerIds、同じ会議室にいるか・
    // 近くにいるか)に応じて自動購読する。「会議画面」機能(2026-09追加)も
    // この近接判定をそのまま使い、会議室の外の人には影響しない。
    // Audio(近接音声通話)は全体アナウンスエリアの相手も含む
    // audioEligiblePeerIdsを使う。ScreenShareだけは対象外とし、「自動視聴」
    // effect(selectedScreenSharerId)側で個別に制御する。
    const applySubscription = (
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (publication.kind === Track.Kind.Audio) {
        publication.setSubscribed(
          audioEligiblePeerIdsRef.current.includes(participant.identity),
        );
        return;
      }
      if (publication.source !== Track.Source.Camera) return;
      publication.setSubscribed(
        eligiblePeerIdsRef.current.includes(participant.identity),
      );
    };

    const clearScreenShare = (identity: string) => {
      delete screenSharePublicationsRef.current[identity];
      setScreenPreviewImages((prev) => {
        if (!(identity in prev)) return prev;
        const next = { ...prev };
        delete next[identity];
        return next;
      });
      if (selectedScreenSharerIdRef.current === identity) {
        setSelectedScreenSharerId(null);
      }
    };

    const setterFor = (kind: Track.Kind, source: Track.Source) => {
      if (kind === Track.Kind.Audio) return setRemoteStreams;
      if (source === Track.Source.ScreenShare) return setRemoteScreenStreams;
      return setRemoteCallStreams;
    };

    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub, participant) => {
        if (!isManagedKind(pub)) return;
        const stream = new MediaStream([track.mediaStreamTrack]);
        setterFor(track.kind, pub.source)((prev) => ({
          ...prev,
          [participant.identity]: stream,
        }));

        // 画面共有は、相手が入室前(またはタブ非アクティブ中)から配信して
        // いたトラックへ後から購読(後乗り)した場合、SFU側のキーフレーム
        // 要求が配信側のエンコード遅延と絡んで届かず、映像が黒いまま固まる
        // ことがある(D-1)。カメラは近接判定で購読が繰り返し再評価される
        // ため自然に復旧するが、画面共有は選択時の一度きりの購読しか
        // 行わないため取りこぼすと直らない。購読が確立した直後に一度だけ
        // 購読をOFF→ONへ切り替え、新しいネゴシエーションでキーフレームを
        // 改めて要求させることで復旧を試みる。
        // 重要: このsetSubscribed(true)自体がこのTrackSubscribedハンドラを
        // 再度発火させるため、trackSid単位で「既に予約済みか」を記録して
        // おかないと、自分自身の再購読をきっかけに無限にトグルを繰り返して
        // しまう(G-1で発覚した、約1〜2秒間隔でプレビューがちらつく不具合の
        // 原因はこれだった)。
        if (
          pub.source === Track.Source.ScreenShare &&
          !kickedScreenShareTrackSidsRef.current.has(pub.trackSid)
        ) {
          kickedScreenShareTrackSidsRef.current.add(pub.trackSid);
          setTimeout(() => {
            if (!pub.isSubscribed) return;
            pub.setSubscribed(false);
            setTimeout(() => {
              if (livekitRoomRef.current === room) pub.setSubscribed(true);
            }, 300);
          }, 1500);
        }
      })
      .on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
        setterFor(track.kind, pub.source)((prev) => {
          if (!(participant.identity in prev)) return prev;
          const next = { ...prev };
          delete next[participant.identity];
          return next;
        });
      })
      .on(RoomEvent.TrackPublished, (publication, participant) => {
        if (publication.source === Track.Source.ScreenShare) {
          screenSharePublicationsRef.current[participant.identity] =
            publication;
          // 既にこの相手を選択中(共有の終了→再開など)であれば即座に再購読する
          if (selectedScreenSharerIdRef.current === participant.identity) {
            publication.setSubscribed(true);
          }
          return;
        }
        applySubscription(publication, participant);
      })
      .on(RoomEvent.TrackUnpublished, (publication, participant) => {
        if (publication.source === Track.Source.ScreenShare) {
          clearScreenShare(participant.identity);
          kickedScreenShareTrackSidsRef.current.delete(publication.trackSid);
        }
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        [setRemoteStreams, setRemoteCallStreams, setRemoteScreenStreams].forEach(
          (setter) => {
            setter((prev) => {
              if (!(participant.identity in prev)) return prev;
              const next = { ...prev };
              delete next[participant.identity];
              return next;
            });
          },
        );
        clearScreenShare(participant.identity);
      })
      // タブ非アクティブ化やスリープ等でLiveKit SDK自身の自動再接続
      // (バックオフ最大10回・合計約44秒)が尽きた場合のフォールバック。
      // ただし自分でroom.disconnect()した場合(CLIENT_INITIATED)や、
      // サーバー側の意図的な切断(重複ID・強制退室・ルーム削除)では
      // 再接続を試みない。
      .on(RoomEvent.Reconnecting, () => {
        console.info("[livekit] reconnecting...");
      })
      .on(RoomEvent.Reconnected, () => {
        console.info("[livekit] reconnected (SDK auto-recovery)");
        // 再接続完了の直後は、近接判定に基づく購読(setSubscribed)が
        // 反映されない/やり直しが必要なことがあるため明示的に呼び直す
        // (2026-09報告: スマホの画面オフ→復帰で相手の音声が聞こえない
        // 不具合の対策)。
        applyProximitySubscriptionsRef.current();
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (cancelled) return;
        if (
          reason === DisconnectReason.CLIENT_INITIATED ||
          reason === DisconnectReason.DUPLICATE_IDENTITY ||
          reason === DisconnectReason.PARTICIPANT_REMOVED ||
          reason === DisconnectReason.ROOM_DELETED
        ) {
          return;
        }
        console.warn("[livekit] disconnected, attempting manual reconnect", {
          reason,
        });
        setLivekitConnected(false);
        // 画面共有はブラウザの仕様上、ユーザー操作なしでのgetDisplayMedia
        // 再取得が許可されないため自動復元できない。切れたことが伝わるよう
        // 状態だけ倒し、再開はユーザーの再操作に委ねる。
        if (screenSharingRef.current) {
          screenStreamRef.current = null;
          setScreenSharing(false);
          if (selfState.current) {
            selfState.current.sharingScreen = false;
            requestPresenceTrack();
          }
          setShareError(t("screenShare.disconnected"));
        }
        connect();
      });

    // トークン取得→接続。タブ復帰時のRoomEvent.Disconnectedハンドラからも
    // 同じ手順で再接続できるよう、名前付き関数として括り出す。
    const connect = async () => {
      try {
        const res = await fetch("/api/livekit-token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomId,
            identity: selfId.current,
          }),
        });
        if (!res.ok) throw new Error("token取得失敗");
        const { token, url } = await res.json();
        if (cancelled) return;
        await room.connect(url, token, { autoSubscribe: false });
        if (!cancelled) setLivekitConnected(true);

        // 接続前から既に画面共有中だった相手のpublicationは、
        // RoomEvent.TrackPublished(接続後に新規発行された場合にしか
        // 発火しない)では拾えないため、ここでroom.remoteParticipantsを
        // 一度走査してscreenSharePublicationsRefへ補完する。これが
        // 無いと、後から入室した人からは相手の画面共有が(「共有中」
        // 表示は出るが)黒いプレビューのまま見られない不具合になる
        // (カメラ・音声は近接判定で購読が繰り返し再評価されるため
        // 影響を受けない)。
        room.remoteParticipants.forEach((participant) => {
          participant.videoTrackPublications.forEach((pub) => {
            if (pub.source !== Track.Source.ScreenShare) return;
            screenSharePublicationsRef.current[participant.identity] = pub;
            if (selectedScreenSharerIdRef.current === participant.identity) {
              pub.setSubscribed(true);
            }
          });
        });

        // 意図しない切断からの再接続の場合、マイク/カメラのON/OFFトグルは
        // ONのままトラックだけが失われているので、現在の状態に合わせて
        // 再パブリッシュする(既に許可済みのgetUserMediaなので通常は
        // ユーザー操作なしで復帰できる)。
        if (micEnabledRef.current) {
          room.localParticipant
            .setMicrophoneEnabled(true)
            .then(() =>
              applyNoiseFilterProcessor(room, noiseFilterEnabledRef.current),
            )
            .catch((err) => console.warn("[livekit] mic再パブリッシュ失敗", err));
        }
        if (inCallRef.current) {
          room.localParticipant
            .setCameraEnabled(true, CAMERA_CAPTURE_OPTIONS, CAMERA_PUBLISH_OPTIONS)
            .catch((err) =>
              console.warn("[livekit] カメラ再パブリッシュ失敗", err),
            );
        }
      } catch {
        if (!cancelled) {
          setMicError(t("mic.connectionFailed"));
        }
      }
    };
    connect();

    return () => {
      cancelled = true;
      room.disconnect();
      if (livekitRoomRef.current === room) livekitRoomRef.current = null;
      screenSharePublicationsRef.current = {};
      kickedScreenShareTrackSidsRef.current = new Set();
      setSelectedScreenSharerId(null);
      setScreenPreviewImages({});
      setLivekitConnected(false);
    };
  }, [joined, roomId]);

  // ---- 画面共有の選択視聴:選んだ相手のpublicationだけを購読する ----
  // 同時に複数を視聴することはできないため、選択が変わるたびに「選ばれて
  // いる相手だけsubscribed=true、それ以外は全員false」を毎回付け直す。
  useEffect(() => {
    Object.entries(screenSharePublicationsRef.current).forEach(
      ([identity, publication]) => {
        publication.setSubscribed(
          !receptionSuspended && identity === selectedScreenSharerId,
        );
      },
    );
  }, [selectedScreenSharerId, receptionSuspended]);

  // ---- 退出:バーチャル空間から抜けて入室前の画面に戻る ----
  // joinedをfalseにすることで、Realtimeチャンネルの購読解除・マイクや
  // 画面共有ストリームの解放・WebRTC接続のクローズなど、既存の
  // 「joined依存のエフェクトのクリーンアップ」が一通り走る。playersは
  // ここで明示的に空にしておかないと、次に入室した際に前のルームの
  // 参加者が残ったまま表示されてしまう。
  // マイク/ビデオ通話/画面共有のON/OFF表示状態も明示的にリセットする。
  // クリーンアップ側はストリーム(実体)を止めるだけでこれらのReact
  // stateまでは戻さないため、ここでリセットしないと次のルームでも
  // ボタンがONのまま(かつストリームが無いのでOFFに戻せない)表示に
  // なってしまっていた。
  const handleLeaveRoom = useCallback(() => {
    setJoined(false);
    setPlayers({});
    setMicEnabled(false);
    setMicError(null);
    setScreenSharing(false);
    setInCall(false);
    setCallError(null);
    // 2026-09報告のバグ修正: 「会議モード」モーダル(meetingViewOpen)・
    // 画面共有の全画面表示(expandedMedia)関連のstateも、上と同じ理由
    // (このコンポーネントは再入室時もアンマウントされないため、明示的に
    // リセットしないと前回の表示状態が残ったまま)でリセットしないと、
    // 会議モードのまま退出→ロビーから再入室した際に、参加者が誰もいない
    // 真っ黒な会議モード画面から始まってしまっていた。
    setMeetingViewOpen(false);
    setExpandedMedia(null);
    setSelectedScreenSharerId(null);
    setScreenAreaZoom(1);
    setFullscreenZoom(1);
    // 録画・字幕機能(2026-10追加)も同じ理由でリセットする。自分が録画
    // していた場合は、動画・文字起こしテキストの保存とロック解除までまと
    // めて行うstopRecordingを呼ぶ。
    // 2026-10報告のバグ修正: stopRecording()(recorder.stop())は非同期で、
    // 実際の保存処理(saveCaptionsLocally)はMediaRecorderのonstopが発火
    // してから少し後に実行される。以前はこの直後に無条件でsetCaptionLines
    // ([])していたため、onstopが実行される前に字幕バッファが空になって
    // しまい、動画は保存されるのに文字起こしテキストだけ保存されない
    // (空のまま保存をスキップする)不具合があった。自分が録画中だった
    // 場合はクリアせず、onstop側の保存完了後のクリアに任せる。
    if (recordingOwnerIdRef.current === selfId.current) {
      stopRecording();
    } else {
      setCaptionLines([]);
    }
    stopLocalSpeechPipeline();
  }, []);

  // ---- 入室処理 ----
  // 表示名・言語・アバター設定(avatar_mode/avatar_icon_url)の保存は
  // いずれもprofilesテーブルへのfire-and-forgetなUPDATEだったため、
  // ほぼ同時に複数回呼ばれると、後から発行したはずの新しい値が、
  // 先に発行したが応答が遅れた古いUPDATEに後から上書きされてしまう
  // レース条件があった(2026-10報告: アイコンをアップロードした直後に
  // タブ切り替え等で別のUPDATEが発行され、ネットワークの応答順序が
  // 入れ替わった結果、Storageには画像が残るのにDBのavatar_icon_urlだけ
  // nullに戻ってしまっていた)。呼び出した順番どおりに適用されることを
  // 保証するため、profilesへの書き込みを1本のPromiseチェーンに直列化
  // する(display_name/locale/avatar_mode・avatar_icon_urlはすべて同じ
  // 行の別々の列を更新するだけなので、直列化しても他の操作を妨げない)。
  const profileWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueueProfileWrite = useCallback(
    (
      run: () => PromiseLike<{ error: { message: string } | null }>,
      errorLabel: string,
    ) => {
      profileWriteQueueRef.current = profileWriteQueueRef.current
        .catch(() => {})
        .then(() => run())
        .then(({ error }) => {
          if (error) {
            // eslint-disable-next-line no-console
            console.error(errorLabel, error);
          }
        });
    },
    [],
  );

  // 表示名をprofiles.display_nameへ保存し、次回ログイン時のデフォルト値に
  // する(管理者・ゲストいずれのアカウントでも、認証済みユーザーは全員
  // 自分自身のprofiles行を持つため同じ経路でよい。viewOnly(他人の招待URL
  // を一時閲覧中)でも自分自身のprofiles行は更新できる)。display_nameは
  // 権限昇格防止トリガーの対象外の通常の列のため、"profiles: update own"
  // RLS(user_id = auth.uid())の範囲で直接updateしてよい(2026-09報告:
  // 以前は入室画面・設定画面どちらで変更してもDBには一切保存されず、
  // 次回ログイン時には最初にGoogleアカウントから取り込んだ名前に戻って
  // いた)。
  const saveDisplayName = useCallback(
    (name: string) => {
      const userId = authUserIdRef.current;
      if (!userId) return;
      enqueueProfileWrite(
        () =>
          supabase
            .from("profiles")
            .update({ display_name: name })
            .eq("user_id", userId),
        "表示名の保存に失敗しました",
      );
    },
    [supabase, enqueueProfileWrite],
  );

  // 設定パネルの言語ボタンで選んだ言語を、次回ログイン時・別デバイスでも
  // 引き継げるようprofiles.locale(アカウント単位)へ保存する。
  // display_nameの保存(saveDisplayName)と同じ方式(RLS: update own)。
  const saveLocale = useCallback(
    (next: Locale) => {
      const userId = authUserIdRef.current;
      if (!userId) return;
      enqueueProfileWrite(
        () =>
          supabase
            .from("profiles")
            .update({ locale: next })
            .eq("user_id", userId),
        "言語設定の保存に失敗しました",
      );
    },
    [supabase, enqueueProfileWrite],
  );

  // アバター/アイコンの表示方式・アイコンURLをprofiles.avatar_mode/
  // avatar_icon_urlへ保存する(2026-10追加、saveDisplayName/saveLocaleと
  // 同じ方式)。アイコンURLはmodeが"avatar"のときも消さずに渡す
  // (一時的にスプライト表示へ切り替えても、アップロード済みの画像は
  // 失わずに残しておくため)。
  const saveAvatarSettings = useCallback(
    (mode: AvatarMode, iconUrl: string | null) => {
      const userId = authUserIdRef.current;
      if (!userId) return;
      enqueueProfileWrite(
        () =>
          supabase
            .from("profiles")
            .update({ avatar_mode: mode, avatar_icon_url: iconUrl })
            .eq("user_id", userId),
        "アイコン設定の保存に失敗しました",
      );
    },
    [supabase, enqueueProfileWrite],
  );

  const handleJoin = useCallback(async () => {
    setRoomJoinError(null);
    // ロビー画面を開いたまま長時間放置すると、ログインセッションが裏側で
    // 切れていることがある(2026-09報告: 表示上は入室できたように見えて
    // マップ読み込み・音声接続がエラーも出さず失敗し続ける不具合の原因)。
    // 入室処理を始める前に必ずセッションを確認し、切れていれば入室させず
    // ログイン画面へ遷移させる。
    setIsJoining(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      const base = "/";
      const separator = base.includes("?") ? "&" : "?";
      window.location.href = `${base}${separator}error=session_expired`;
      return;
    }

    if (isMemberEntry) {
      // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
      // 入室の直前にもう一度サーバー側でメンバーかどうかを確かめる
      // (2026-11追加。handleLeaveRoom/handleJoinはページを再読み込み
      // しないため、入室中に一覧から外されても古い状態のまま会議室の
      // 画面まで進んでしまうのを防ぐ)。
      const allowed = await checkMemberRoomAccess(roomId);
      if (!allowed) {
        setIsJoining(false);
        window.location.href = "/";
        return;
      }
    }

    setIsJoining(false);
    const name =
      nameInput.trim().slice(0, DISPLAY_NAME_MAX_LENGTH) ||
      t("room.guestDefaultName", { id: selfId.current.slice(0, 4) });
    // マップ中央が障害物と重なっていたら、その障害物の上端のすぐ上へ押し出す
    const spawn = resolveSpawnPosition(
      mapSizeRef.current.width / 2,
      mapSizeRef.current.height / 2,
      obstacles,
    );
    // アイコンモードでまだ1枚もアップロードしていない(selectedIconUrlが
    // 無い)場合は、avatarImageを空にしておく(丸枠に表示名の先頭1文字を
    // 表示するフォールバックはAvatar.tsx側で行う)。
    const useIcon = selectedAvatarMode === "icon";
    const initial: PlayerState = {
      id: selfId.current,
      userId: authUserIdRef.current ?? undefined,
      name,
      color: randomColor(),
      avatarImage: useIcon ? (selectedIconUrl ?? "") : selectedAvatar,
      avatarMode: useIcon ? "icon" : "avatar",
      status: "available",
      x: spawn.x,
      y: spawn.y,
      dir: "down",
      moving: false,
      buildGeneration: BUILD_GENERATION,
      deploymentId: DEPLOYMENT_ID,
    };
    selfState.current = initial;
    // 会議室退室時・タブ復帰時に「自分が設定しているステータス」へ戻す
    // 基準値。入室のたびに既定値へ揃える。
    manualStatusRef.current = "available";
    setPlayers((prev) => ({ ...prev, [initial.id]: initial }));
    setSettingsNameInput(name);
    setSettingsAvatar(selectedAvatar);
    setSettingsAvatarMode(useIcon ? "icon" : "avatar");
    setSettingsIconUrl(selectedIconUrl);
    setAssetsReady(false);
    setJoined(true);
    saveDisplayName(name);
    // 段階E-5-1b(2026-11-25)。名前がDBに保存された(入室できた)ので、
    // 一時保存していた入力途中の名前は不要になる。
    clearNameDraft(user.id);
  }, [
    nameInput,
    selectedAvatar,
    selectedAvatarMode,
    selectedIconUrl,
    obstacles,
    saveDisplayName,
    supabase,
    isMemberEntry,
    roomId,
  ]);

  // ---- 入室直後:自分のアバターの向き別スプライトをプリロードし、完了する
  // まで移動・向き変更操作をロックする(向き変更時に初めて画像取得が走り、
  // 数秒ラグって見える問題への対策)。対象は自分のアバター画像のみで、
  // 背景画像やLiveKit接続などは対象にしない。 ----
  useEffect(() => {
    if (!joined) return;
    const avatarImage = selfState.current?.avatarImage;
    if (!avatarImage) {
      setAssetsReady(true);
      return;
    }

    let cancelled = false;
    const dirs: PlayerState["dir"][] = ["up", "down", "left", "right"];
    const paths = Array.from(
      new Set(dirs.map((dir) => getAvatarSpritePath(avatarImage, dir))),
    );

    const preload = (src: string) =>
      new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => resolve();
        // 向きごとの画像を持たないアバターがあり、その分は404になる。
        // 失敗してもロードをブロックしたくないので成功と同様に完了扱いする。
        img.onerror = () => resolve();
        img.src = src;
      });

    const ASSET_LOAD_TIMEOUT_MS = 5000; // 何らかの理由で完了しない場合の保険
    const timeout = new Promise<void>((resolve) =>
      setTimeout(resolve, ASSET_LOAD_TIMEOUT_MS),
    );

    Promise.race([Promise.all(paths.map(preload)), timeout]).then(() => {
      if (!cancelled) setAssetsReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [joined]);

  // ---- マップレイアウト:refをstateと同期(移動ループなど、effect外から常に最新値を読むため) ----
  useEffect(() => {
    assetsReadyRef.current = assetsReady;
  }, [assetsReady]);
  useEffect(() => {
    obstaclesRef.current = obstacles;
  }, [obstacles]);
  useEffect(() => {
    meetingZonesRef.current = meetingZones;
  }, [meetingZones]);
  useEffect(() => {
    warpPointsRef.current = warpPoints;
  }, [warpPoints]);
  useEffect(() => {
    mapSizeRef.current = mapSize;
  }, [mapSize]);
  useEffect(() => {
    cameraBoundaryRef.current = cameraBoundary;
  }, [cameraBoundary]);
  useEffect(() => {
    fullMapViewRef.current = isFullMapView;
  }, [isFullMapView]);

  // ---- マップレイアウト:選んだルームのテンプレートから読み込む ----
  // マップの編集はマスターがテンプレートに対して行う運用に一本化した
  // ため、ルーム側では読み込みのみ(保存・追加・削除・ドラッグ編集は
  // 廃止)。テンプレートは全ルーム共通のマスターデータなので、
  // 各ルームで個別に保存する必要がない。
  useEffect(() => {
    if (!joined) return;
    // 2026-09 QA指摘: 他の大半の非同期effectと異なりcancelledガードが
    // 無く、テンプレート切替(roomId変更)や退室(joined変更)が短時間に
    // 連続した場合、既にアンマウント/差し替え済みの古いfetchの結果で
    // setState群が呼ばれてしまう経路があった。
    let cancelled = false;
    // ルーム切り替え時も、切り替え前のテンプレートがそのまま一瞬表示
    // されないようリセットする(初回入室時はデフォルト値の表示を防ぐため
    // どちらも同じフラグで扱う)。
    setTemplateLoaded(false);
    (async () => {
      try {
        // 2026-09 QA指摘(新規不具合): 以前はここで props の rooms(=
        // app/page.tsxのサーバーコンポーネントがページ表示時に1回だけ
        // 取得したスナップショット)からtemplate_idを読んでいた。招待URL
        // 経由のゲストが入室前のロビー画面で待っている間に管理者がルーム
        // デザインを変更すると、既に入室済みの参加者はforce-leaveの
        // broadcastで強制退出・再入室させられる一方、まだRealtime
        // チャンネルを購読していないロビー待機中のゲストにはbroadcastが
        // 届かない。その結果、ロビーで待っていたゲストだけが古い
        // template_idのまま入室してしまい、見た目上は別のルームデザインに
        // 見えるのに、実際には同じLiveKitルーム(roomIdは変わらないため)
        // に接続され、音声・映像・画面共有がそのまま繋がってしまっていた。
        // 入室する瞬間に必ずDBからtemplate_idを取り直すことで解消する。
        const { data: roomRow } = isMemberEntry
          ? await (async () => {
              // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
              const res = await supabase.rpc("get_member_room_entry", {
                p_room_id: roomId,
              });
              const matched = (
                res.data as Array<{ template_id: string | null }> | null
              )?.[0];
              return {
                data: matched ? { template_id: matched.template_id } : null,
              };
            })()
          : await supabase
              .from("rooms")
              .select("template_id")
              .eq("id", roomId)
              .maybeSingle();
        if (cancelled || !roomRow?.template_id) return;
        const templateId = roomRow.template_id;

        const { data } = await supabase
          .from("templates")
          .select(
            "background_image_url, obstacles, meeting_area, warp_points, map_width, map_height, spawn_x, spawn_y, placed_objects, camera_boundary, logo_zones, default_logo_image_url",
          )
          .eq("id", templateId)
          .maybeSingle();
        if (cancelled || !data) return;

        if (data.background_image_url) {
          setBackgroundImageUrl(data.background_image_url);
        }

        setDefaultLogoImageUrl(data.default_logo_image_url ?? null);
        if (Array.isArray(data.logo_zones)) {
          setLogoZones(
            (data.logo_zones as Array<Partial<LogoZone>>).map((z, i) => ({
              id: z.id ?? `logo-zone-${i}`,
              x: z.x ?? 0,
              y: z.y ?? 0,
              width: z.width ?? NEW_ITEM_SIZE,
              height: z.height ?? NEW_ITEM_SIZE,
            })),
          );
        }

        // ②-2(2026-11追加)。持ち主でもメンバーでも呼ぶ(get_room_logo_info
        // 自身が入れる条件を持つ)。先にnullへ戻してから取得することで、
        // 失敗時・ルーム切り替え時に前のルームのロゴが残らないようにする
        // (失敗時はnullのままテンプレートのロゴにフォールバックするため、
        // 入室自体は止めない)。
        setRoomLogoImageUrl(null);
        setRoomPlanForLogo(null);
        try {
          const { data: logoInfoRows, error: logoInfoError } =
            await supabase.rpc("get_room_logo_info", { p_room_id: roomId });
          if (logoInfoError) {
            // eslint-disable-next-line no-console
            console.error("ルームロゴ情報の取得に失敗しました", logoInfoError);
          } else if (!cancelled) {
            const logoInfo = (
              logoInfoRows as
                | Array<{ logo_image_url: string | null; plan: string | null }>
                | null
            )?.[0];
            setRoomLogoImageUrl(logoInfo?.logo_image_url ?? null);
            setRoomPlanForLogo(
              (logoInfo?.plan as PlanId | undefined) ?? null,
            );
          }
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error("ルームロゴ情報の取得に失敗しました", err);
        }

        if (data.map_width && data.map_height) {
          setMapSize({ width: data.map_width, height: data.map_height });
        }

        let loadedObstacles: Obstacle[] | null = null;
        if (Array.isArray(data.obstacles)) {
          loadedObstacles = (data.obstacles as Array<Partial<Obstacle>>).map(
            (o, i) => ({
              id: o.id ?? `obstacle-${i}`,
              x: o.x ?? 0,
              y: o.y ?? 0,
              width: o.width ?? NEW_ITEM_SIZE,
              height: o.height ?? NEW_ITEM_SIZE,
              label: o.label ?? "🧱 壁",
              rotation: o.rotation ?? 0,
            }),
          );
          setObstacles(loadedObstacles);
        }

        // 初期位置の反映:テンプレートにアバター初期位置(spawn_x/y)が設定
        // されていればそちらを、なければ現在位置(handleJoin時点のマップ中心)
        // を基準にし、障害物と重なっていれば上端のすぐ上へ押し出す。
        if (selfState.current) {
          const baseX = data.spawn_x ?? selfState.current.x;
          const baseY = data.spawn_y ?? selfState.current.y;
          const resolved = resolveSpawnPosition(
            baseX,
            baseY,
            loadedObstacles ?? obstaclesRef.current,
          );
          if (
            resolved.x !== selfState.current.x ||
            resolved.y !== selfState.current.y
          ) {
            selfState.current.x = resolved.x;
            selfState.current.y = resolved.y;
            const updated = selfState.current;
            setPlayers((prev) => ({ ...prev, [updated.id]: { ...updated } }));
            requestPresenceTrack();
          }
        }

        const rawZones = data.meeting_area;
        if (rawZones) {
          const zonesArray = Array.isArray(rawZones) ? rawZones : [rawZones];
          const loaded = (zonesArray as Array<Partial<MeetingZone>>).map(
            (z, i) => ({
              id: z.id ?? `meeting-${i}`,
              x: z.x ?? 0,
              y: z.y ?? 0,
              width: z.width ?? NEW_ITEM_SIZE,
              height: z.height ?? NEW_ITEM_SIZE,
              label: z.label ?? "ミーティングエリア",
              kind: z.kind ?? "meeting",
            }),
          );
          setMeetingZones(loaded);
        }

        const rawWarpPoints = data.warp_points;
        if (Array.isArray(rawWarpPoints)) {
          const loadedWarpPoints = (rawWarpPoints as Array<Partial<WarpPoint>>)
            .filter(
              (w) =>
                w.channel === "A" ||
                w.channel === "B" ||
                w.channel === "C" ||
                w.channel === "D",
            )
            .map((w, i) => ({
              id: w.id ?? `warp-${i}`,
              channel: w.channel as "A" | "B" | "C" | "D",
              x: w.x ?? 0,
              y: w.y ?? 0,
              label: w.label ?? "",
            }));
          setWarpPoints(loadedWarpPoints);
        }

        const rawPlacedObjects = data.placed_objects;
        if (Array.isArray(rawPlacedObjects)) {
          const loadedPlacedObjects = (
            rawPlacedObjects as Array<Partial<PlacedObject>>
          )
            .filter((o) => !!o.imageUrl)
            .map((o, i) => ({
              id: o.id ?? `placed-object-${i}`,
              imageUrl: o.imageUrl as string,
              x: o.x ?? 0,
              y: o.y ?? 0,
              width: o.width ?? NEW_ITEM_SIZE,
              height: o.height ?? NEW_ITEM_SIZE,
              rotation: o.rotation ?? 0,
            }));
          setPlacedObjects(loadedPlacedObjects);
        }

        const rawCameraBoundary = data.camera_boundary as Partial<Rect> | null;
        setCameraBoundary(
          rawCameraBoundary &&
            typeof rawCameraBoundary.x === "number" &&
            typeof rawCameraBoundary.y === "number" &&
            typeof rawCameraBoundary.width === "number" &&
            typeof rawCameraBoundary.height === "number"
            ? {
                x: rawCameraBoundary.x,
                y: rawCameraBoundary.y,
                width: rawCameraBoundary.width,
                height: rawCameraBoundary.height,
              }
            : null,
        );
      } finally {
        if (!cancelled) setTemplateLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, roomId, isMemberEntry, supabase]);

  // 作業エリア(kind: "work")内にいる間は音声通話・ビデオ通話・画面共有を
  // 一切ONにできない(既にONの場合は入室時点でoffMeetingZone側で強制OFF
  // 済み)。各toggle/startのガードで共通して使う。
  const isInWorkZone = useCallback(() => {
    const zoneId = selfState.current?.meetingZoneId;
    if (!zoneId) return false;
    return (
      meetingZonesRef.current.find((z) => z.id === zoneId)?.kind === "work"
    );
  }, []);

  // ---- 画面共有 ----
  // LiveKit移行Phase4でLiveKit経由に切り替え。screenStreamRefは自分の
  // プレビュー表示専用(LiveKitトラックをラップしたMediaStream)。
  const stopScreenShare = useCallback(async () => {
    screenStreamRef.current = null;
    setScreenSharing(false);
    if (selfState.current) {
      selfState.current.sharingScreen = false;
      selfState.current.screenPreviewDataUrl = null;
      requestPresenceTrack();
    }
    const room = livekitRoomRef.current;
    if (room) {
      try {
        await room.localParticipant.setScreenShareEnabled(false);
      } catch {
        // 既に切れている場合などは無視
      }
    }
  }, []);

  // 画面共有中に(会議室・ミーティングエリアへ)入室した瞬間、その場で
  // 改めて排他制御の主張(claim)を送り直す。startScreenShare開始時点の
  // 主張と全く同じ処理を入室時にも行うことで、「エリアの外で共有を
  // 開始してからエリアに入る」という順序でも正しく排他制御が効くように
  // する(2026-09報告: この処理が無いと、先にエリア内で共有していた人の
  // 共有がオフにならず、一時的に2人分表示されてしまっていた)。
  const claimScreenShareIfSharing = useCallback((zoneId: string) => {
    const self = selfState.current;
    if (!self?.sharingScreen) return;
    const claimedAt = Date.now();
    activeScreenShareClaimRef.current = {
      peerId: selfId.current,
      claimedAt,
      zoneId,
    };
    channelRef.current?.send({
      type: "broadcast",
      event: "screen-share-claim",
      payload: { peerId: selfId.current, claimedAt, zoneId },
    });
  }, []);

  const startScreenShare = useCallback(async () => {
    setShareError(null);

    if (isInWorkZone()) {
      setShareError(t("screenShare.disabledInWorkArea"));
      return;
    }

    if (
      screenShareRemainingRef.current !== null &&
      screenShareRemainingRef.current <= 0
    ) {
      setShareError(t("screenShare.dailyLimitReached"));
      return;
    }

    // スマホ(特にiPhoneのSafari)は画面共有API自体に対応していないため、
    // 呼び出す前に判定して分かりやすいメッセージを出す
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      setShareError(t("screenShare.unsupportedDevice"));
      return;
    }

    const room = livekitRoomRef.current;
    if (!room) {
      setShareError(t("screenShare.notConnected"));
      return;
    }

    try {
      // 画質調査(2026-11-27)の結果に基づく設定(VP9・最大1920x1080・
      // 10fps・2Mbps・maintain-resolution・simulcast無効・VP8バックアップ)。
      // 全員(運営者かどうかに関係なく)この設定を使う
      // (lib/screenShareProfiles.ts参照)。キャプチャの指定(第2引数)は
      // undefinedのままにし、LiveKitの既定の挙動に任せる(Safari 17で
      // 解像度を明示すると低画質になる既知の不具合を避けるため)。
      const publication = await room.localParticipant.setScreenShareEnabled(
        true,
        undefined,
        SCREEN_SHARE_PUBLISH_OPTIONS,
      );
      const track = publication?.track;
      if (!track) throw new Error(t("screenShare.trackUnavailable"));
      screenStreamRef.current = new MediaStream([track.mediaStreamTrack]);
      setScreenSharing(true);

      if (selfState.current) {
        selfState.current.sharingScreen = true;
        requestPresenceTrack();
      }

      // 画面共有は同じ会議室内では同時に1人まで(必須機能。会議室の外・
      // ミーティングエリアの画面共有機能は変更しない=従来通り複数人が
      // 同時に共有できる)。自分が今いる会議室(kind: conference)にいる
      // 場合のみ主張(claim)を送り、同じ会議室で既に共有中だった相手が
      // いれば強制的にオフにさせる。
      const zoneId = selfState.current?.meetingZoneId ?? null;
      if (zoneId && isConferenceZone(zoneId)) {
        claimScreenShareIfSharing(zoneId);
      }

      // ブラウザ標準の「共有を停止」ボタンが押された場合にも終了処理を行う
      track.mediaStreamTrack.addEventListener("ended", () => {
        stopScreenShare();
      });

      // 選択前プレビュー用に、共有開始時点の最初の1フレームだけを
      // 静止画として他の参加者へ配信する(ライブ映像は選択されるまで
      // 誰にも購読させないため、これが無いと共有中かどうかしか分からない)。
      // broadcastは既に入室中の相手にしか届かない(後から入室した人には
      // 再配信されない)ため、presence(selfState.screenPreviewDataUrl)にも
      // 同じ画像を乗せておき、後から入室した人にもsync時点で渡るようにする。
      captureFirstFrame(track.mediaStreamTrack).then((dataUrl) => {
        if (dataUrl && selfState.current) {
          selfState.current.screenPreviewDataUrl = dataUrl;
          requestPresenceTrack();
          channelRef.current?.send({
            type: "broadcast",
            event: "screen-preview",
            payload: { id: selfState.current.id, dataUrl },
          });
          // Supabase Realtimeのbroadcastは(broadcast:{self:true}を
          // 明示しない限り)送信者自身には返ってこないため、上のsend()
          // だけでは自分自身のscreenPreviewImagesに反映されず、常に
          // 「共有中...」のプレースホルダのままになっていた(2026-09
          // 報告)。他の参加者と同じ静止画表示にするため、自分の分は
          // ここでローカルに直接反映する。
          setScreenPreviewImages((prev) => ({
            ...prev,
            [selfState.current!.id]: dataUrl,
          }));
        }
      });
    } catch {
      // 選択画面でキャンセルした場合などはここに来る。エラー扱いにはしない。
    }
  }, [stopScreenShare, isInWorkZone, claimScreenShareIfSharing]);

  // 2026-09 QA指摘: 連打防止の処理中フラグが無く、高速連打でstart/stopの
  // 呼び出しが二重に走りうる(LiveKit SDKへの重複リクエスト)ため、
  // トグル関数側に処理中ガードを追加する。
  const screenShareToggleInFlightRef = useRef(false);
  const toggleScreenShare = useCallback(async () => {
    if (screenShareToggleInFlightRef.current) return;
    screenShareToggleInFlightRef.current = true;
    try {
      if (screenSharing) {
        await stopScreenShare();
      } else {
        await startScreenShare();
      }
    } finally {
      screenShareToggleInFlightRef.current = false;
    }
  }, [screenSharing, stopScreenShare, startScreenShare]);

  // ---- ビデオ通話(LiveKit移行Phase3でLiveKit経由に切り替え) ----
  // カメラの取得・送信はlivekitRoomRef(LiveKit)側が担う。cameraStreamRefは
  // 自分のプレビュー表示用に、LiveKitが発行したトラックをラップした
  // MediaStreamを保持するだけに用途を変えた(自前メッシュへは送らない)。
  const stopVideoCall = useCallback(async () => {
    cameraStreamRef.current = null;
    setInCall(false);
    if (selfState.current) {
      selfState.current.inCall = false;
      requestPresenceTrack();
    }
    const room = livekitRoomRef.current;
    if (room) {
      try {
        await room.localParticipant.setCameraEnabled(false);
      } catch {
        // 既に切れている場合などは無視
      }
    }
  }, []);

  const startVideoCall = useCallback(async () => {
    setCallError(null);
    if (isInWorkZone()) {
      setCallError(t("videoCall.disabledInWorkArea"));
      return;
    }
    if (
      videoCallRemainingRef.current !== null &&
      videoCallRemainingRef.current <= 0
    ) {
      setCallError(t("videoCall.dailyLimitReached"));
      return;
    }
    const room = livekitRoomRef.current;
    if (!room) {
      setCallError(t("videoCall.notConnected"));
      return;
    }
    try {
      // ビデオ通話のプレビューは常時表示プレビュー行(210x140px)程度の
      // 枠でしか表示しないが、ブラウザの表示拡大率(例:1.25倍)がかかると
      // 実際の点(デバイスピクセル)では約262x175点になるため、320x240
      // (4:3、枠の比率と同じ)に抑える(2026-11-27見直し。画面共有は
      // 文字が読めることが重要なため対象外。こちらはsetScreenShareEnabled
      // 側で別に設定、lib/screenShareProfiles.ts参照)。低解像度1層のみで
      // 十分なためsimulcastも無効化する(lib/cameraSettings.ts参照)。
      const publication = await room.localParticipant.setCameraEnabled(
        true,
        CAMERA_CAPTURE_OPTIONS,
        CAMERA_PUBLISH_OPTIONS,
      );
      const track = publication?.track;
      if (!track) throw new Error(t("videoCall.trackUnavailable"));
      cameraStreamRef.current = new MediaStream([track.mediaStreamTrack]);
      setInCall(true);

      if (selfState.current) {
        selfState.current.inCall = true;
        requestPresenceTrack();
      }

      // 以前はカメラのトラックが終了した際に自動でビデオ通話をOFFにして
      // いたが、画面共有(setScreenShareEnabled)を開始した際にもこの
      // "ended"が発火してビデオ通話まで巻き添えでOFFになってしまう
      // 不具合があった(2026-09報告)。画面共有中もビデオ通話はONのまま
      // 維持したいとの要望のため、この自動OFFの仕組み自体を廃止した。
    } catch {
      setCallError(t("videoCall.cameraUnavailable"));
    }
  }, [isInWorkZone]);

  // 2026-09 QA指摘: toggleScreenShareと同じ理由で処理中ガードを追加。
  const videoToggleInFlightRef = useRef(false);
  const toggleVideoCall = useCallback(async () => {
    if (videoToggleInFlightRef.current) return;
    videoToggleInFlightRef.current = true;
    try {
      if (inCall) {
        await stopVideoCall();
      } else {
        await startVideoCall();
      }
    } finally {
      videoToggleInFlightRef.current = false;
    }
  }, [inCall, stopVideoCall, startVideoCall]);

  // 相手の位置更新(座標+在室の強い証拠としてのlastMoveAtRef更新)を
  // 反映する共通処理(2026-11追加)。元はSupabaseのmove broadcastハンドラ
  // 内に直接書かれていたのを、IndigoPro経由のmove受信でも同じ処理が
  // 必要になったためここへ切り出した(処理内容・順序は変更していない)。
  const applyIncomingPosition = useCallback(
    (id: string, x: number, y: number) => {
      // 直近で位置を受信した相手は「実在する」ことの強い証拠なので、
      // 下の在室状況の自己修復(2回連続不在で削除)の対象から外すために
      // 記録しておく。
      lastMoveAtRef.current.set(id, Date.now());
      // 同じ理由で、leaveイベント由来の削除猶予タイマーも取り消す
      // (動き続けている=実際には在室している)。
      const pendingLeaveTimer = pendingLeaveTimersRef.current.get(id);
      if (pendingLeaveTimer) {
        clearTimeout(pendingLeaveTimer);
        pendingLeaveTimersRef.current.delete(id);
      }

      // 位置(見た目)はReactのstateを介さず、補間(interpolation)用の
      // target座標だけを更新する。実際の描画は毎フレームのrAFループで行う。
      const posEntry = peerPositionsRef.current.get(id);
      if (posEntry) {
        posEntry.targetX = x;
        posEntry.targetY = y;
      } else {
        peerPositionsRef.current.set(id, {
          currentX: x,
          currentY: y,
          targetX: x,
          targetY: y,
        });
      }
    },
    [],
  );

  // 名前・アバター画像・マイク状態など「見た目以外の情報」が変わった場合、
  // または初めて見る相手の場合だけReactのstateを更新する共通処理
  // (2026-11、元はSupabaseのmove broadcastハンドラ内に直接書かれていたのを
  // 切り出した。比較するフィールド・マージの仕方は変更していない)。
  // 位置(x, y)の変化だけでは再描画を起こさない(近接判定などロジック用には、
  // 下の定期的な同期処理で低頻度に反映する)。
  const applyIncomingPlayerState = useCallback((p: PlayerState) => {
    setPlayers((prev) => {
      const current = prev[p.id];
      if (!current) {
        return { ...prev, [p.id]: p };
      }
      if (
        current.name !== p.name ||
        current.color !== p.color ||
        current.avatarImage !== p.avatarImage ||
        current.carImage !== p.carImage ||
        current.carVisible !== p.carVisible ||
        current.micOn !== p.micOn ||
        current.announcementOn !== p.announcementOn ||
        current.recordingOn !== p.recordingOn ||
        current.sharingScreen !== p.sharingScreen ||
        current.inCall !== p.inCall ||
        current.meetingZoneId !== p.meetingZoneId ||
        current.message !== p.message ||
        current.showMessage !== p.showMessage ||
        current.dir !== p.dir ||
        current.status !== p.status ||
        current.transcriptionStatus !== p.transcriptionStatus
      ) {
        return {
          ...prev,
          [p.id]: { ...current, ...p, x: current.x, y: current.y },
        };
      }
      return prev;
    });
  }, []);

  // indigoモードの予測補間(先読み)用の定数(2026-11追加)。
  const PREDICTION_CAP_MIN_MS = 150;
  const PREDICTION_CAP_MAX_MS = 500;
  const DEFAULT_TYPICAL_INTERVAL_MS = 100; // 実測が無い間の既定の仮定(10Hz相当)
  const TOO_LONG_GAP_MULTIPLIER = 3;
  const DIR_UNIT_VECTORS: Record<PlayerState["dir"], { dx: number; dy: number }> = {
    up: { dx: 0, dy: -1 },
    down: { dx: 0, dy: 1 },
    left: { dx: -1, dy: 0 },
    right: { dx: 1, dy: 0 },
  };

  // 直近2点の実測値から速度(vx/vy, px/秒)を算出し、次の実測値が届くまで
  // その速度で位置を先読みするための状態を更新する(2026-11追加、
  // POSITION_TRANSPORT === "indigo"の場合のみ呼ばれる)。Supabaseモードの
  // peerPositionsRef(実測値のtarget/current)はapplyIncomingPositionが
  // 従来通り別途更新しており、こちらには一切影響しない。
  const updateIndigoPeerMotion = useCallback(
    (
      id: string,
      x: number,
      y: number,
      dir: PlayerState["dir"],
      moving: boolean,
      carVisible: boolean,
      carImage: string | null | undefined,
      serverT: number,
      teleport: boolean,
    ) => {
      const map = indigoPeerMotionRef.current;
      const existing = map.get(id);
      const maxSpeed = carVisible
        ? MOVE_SPEED * getCarMoveSpeedMultiplier(carImage || CAR_IMAGES[0])
        : MOVE_SPEED;
      const dirFallbackVelocity = () => {
        const unit = DIR_UNIT_VECTORS[dir] ?? { dx: 0, dy: 0 };
        return { vx: unit.dx * maxSpeed, vy: unit.dy * maxSpeed };
      };

      const previous = existing?.latest ?? null;
      let vx = 0;
      let vy = 0;
      let typicalIntervalMs = existing?.typicalIntervalMs ?? null;

      if (!moving) {
        vx = 0;
        vy = 0;
      } else if (teleport || !previous) {
        // 初回(速度がまだ求められない)、またはteleport直後(古い実測値を
        // 引きずらない)は、dirと速度定数(車の倍率込み)で代用する。
        ({ vx, vy } = dirFallbackVelocity());
      } else {
        const gapMs = serverT - previous.t;
        const tooLong =
          typicalIntervalMs !== null && gapMs > typicalIntervalMs * TOO_LONG_GAP_MULTIPLIER;
        if (previous.moving === false || tooLong || gapMs <= 0) {
          // 歩き出しの瞬間(直前が静止)・間隔が異常に空いた場合は、
          // 止まっていた位置からの古い差分で速度を求めると歩き出しが
          // 遅く見えるため、dirと速度定数で代用する(typicalIntervalMsは
          // 更新しない=この異常値を「通常の間隔」に含めない)。
          ({ vx, vy } = dirFallbackVelocity());
        } else {
          const dt = gapMs / 1000;
          vx = (x - previous.x) / dt;
          vy = (y - previous.y) / dt;
          const speed = Math.hypot(vx, vy);
          if (speed > maxSpeed) {
            const scale = maxSpeed / speed;
            vx *= scale;
            vy *= scale;
          }
          typicalIntervalMs =
            typicalIntervalMs === null
              ? gapMs
              : typicalIntervalMs * 0.7 + gapMs * 0.3;
        }
      }

      const predictionCapMs = Math.min(
        PREDICTION_CAP_MAX_MS,
        Math.max(
          PREDICTION_CAP_MIN_MS,
          (typicalIntervalMs ?? DEFAULT_TYPICAL_INTERVAL_MS) * 2,
        ),
      );

      map.set(id, {
        latest: { x, y, t: serverT, moving },
        receivedAt: Date.now(),
        vx,
        vy,
        typicalIntervalMs,
        predictionCapMs,
      });
    },
    [],
  );

  // IndigoPro経由でmoveを受信した時の処理(2026-11追加、POSITION_TRANSPORT
  // === "indigo"の場合のみ使われる)。専用のstateイベント(B案)がまだ配線
  // されていない間の暫定措置として、moveのペイロードにPlayerState一式
  // (screenPreviewDataUrlを除く)が乗っているため、Supabase側と同じ
  // applyIncomingPlayerStateで「見た目」情報も同様に反映する。
  const handleIndigoMove = useCallback(
    (id: string, payload: MovePayload) => {
      if (id === selfId.current) return;
      applyIncomingPosition(id, payload.x, payload.y);
      applyIncomingPlayerState({ ...payload, id } as PlayerState);
      updateIndigoPeerMotion(
        id,
        payload.x,
        payload.y,
        payload.dir,
        payload.moving,
        !!payload.carVisible,
        payload.carImage,
        payload.t,
        !!payload.teleport,
      );
      // teleport受信時は、予測補間を使う場合(USE_LEGACY_INTERPOLATION=false)
      // に限り見た目も即座にスナップする(補間でじわじわ追従させない)。
      // Supabaseモード・legacy切替時はpeerPositionsRefの通常のease処理の
      // ままにする(この分岐はindigoモードでしか呼ばれないため、
      // Supabaseモードの挙動には影響しない)。
      if (payload.teleport && !USE_LEGACY_INTERPOLATION) {
        const pos = peerPositionsRef.current.get(id);
        if (pos) {
          pos.currentX = payload.x;
          pos.currentY = payload.y;
        }
      }
    },
    [applyIncomingPosition, applyIncomingPlayerState, updateIndigoPeerMotion],
  );

  // ---- Supabase Realtimeチャンネルの接続 ----
  useEffect(() => {
    if (!joined) return;
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    // presenceの瞬間的なleave→即rejoinを在室状況の変化として扱わない
    // ための猶予時間(下のleaveハンドラ参照)。
    const LEAVE_GRACE_MS = 3000;

    const connectChannel = () => {
      if (cancelled) return;

      const channel = supabase.channel(`avatar-room-${roomId}`, {
        config: { presence: { key: selfId.current } },
      });
      channelRef.current = channel;

      channel
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState<PlayerState>();

          // syncで在室が確認できた相手は、下のleaveハンドラが予約した
          // 「猶予後に削除」のタイマーがあれば取り消す(leave→即rejoinの
          // 瞬間的な揺れ戻りで、実際には消えていなかったことが確定するため)。
          Object.keys(state).forEach((key) => {
            const timer = pendingLeaveTimersRef.current.get(key);
            if (timer) {
              clearTimeout(timer);
              pendingLeaveTimersRef.current.delete(key);
            }
          });

          // syncイベントは複数人が同時に在室状況を更新した際、瞬間的に
          // 不完全なスナップショットが届くことがある。そのタイミングで
          // 「いなくなった」と判断して消してしまうと、実際にはまだ在室している
          // 相手を誤って消してしまうことがあるため、ここでは削除は行わない
          // (削除は正確な情報が来るleaveイベントと、下の定期的な自己修復に任せる)。
          //
          // ただし、名前・アバター画像・マイク状態などは track() が呼ばれた
          // 瞬間にしか更新されないため、既に把握している相手であっても
          // これらの「見た目」情報だけは反映する。位置情報(x, y, 向きなど)は
          // 移動のbroadcastの方が新しいので、そちらは上書きしない。
          setPlayers((prev) => {
            let changed = false;
            const next = { ...prev };
            Object.values(state).forEach((entries) => {
              const p = entries[0] as PlayerState;
              if (p.id === selfId.current) return;
              const current = next[p.id];
              if (!current) {
                next[p.id] = p;
                changed = true;
                // タブが非アクティブな相手は移動(move)broadcastを送れず、
                // 初回マウント時の位置をpeerPositionsRefから拾えないと
                // (0,0)にアバターが表示されてしまう(=見えない扱いに近い)。
                // presenceで新規に把握した時点でここに座標を種まきしておく。
                if (!peerPositionsRef.current.has(p.id)) {
                  peerPositionsRef.current.set(p.id, {
                    currentX: p.x,
                    currentY: p.y,
                    targetX: p.x,
                    targetY: p.y,
                  });
                }
                return;
              }
              if (
                current.name !== p.name ||
                current.color !== p.color ||
                current.avatarImage !== p.avatarImage ||
                current.carImage !== p.carImage ||
                current.carVisible !== p.carVisible ||
                current.micOn !== p.micOn ||
                current.announcementOn !== p.announcementOn ||
                current.recordingOn !== p.recordingOn ||
                current.sharingScreen !== p.sharingScreen ||
                current.inCall !== p.inCall ||
                current.status !== p.status ||
                current.message !== p.message ||
                current.showMessage !== p.showMessage ||
                current.lockedMeetingZoneId !== p.lockedMeetingZoneId ||
                current.lockedMeetingZoneAt !== p.lockedMeetingZoneAt ||
                current.transcriptionStatus !== p.transcriptionStatus
              ) {
                next[p.id] = {
                  ...current,
                  name: p.name,
                  color: p.color,
                  avatarImage: p.avatarImage,
                  carImage: p.carImage,
                  carVisible: p.carVisible,
                  micOn: p.micOn,
                  announcementOn: p.announcementOn,
                  recordingOn: p.recordingOn,
                  sharingScreen: p.sharingScreen,
                  inCall: p.inCall,
                  status: p.status,
                  message: p.message,
                  showMessage: p.showMessage,
                  // 会議室の施錠状態(2026-09報告のバグ修正: これまでこの
                  // 一覧に含まれておらず、既に把握済みの相手の施錠状態が
                  // presence経由では二度と更新されない不具合があった。
                  // broadcast(conference-lock-change)による即時反映を
                  // 補完する、確実に収束させるためのバックストップとして
                  // 追加する)。
                  lockedMeetingZoneId: p.lockedMeetingZoneId,
                  lockedMeetingZoneAt: p.lockedMeetingZoneAt,
                  // 文字起こしの準備状況(2026-10追加)。
                  transcriptionStatus: p.transcriptionStatus,
                };
                changed = true;
              }
            });
            // 自分の最新状態は selfState を優先(presence syncのタイムラグ対策)
            if (
              selfState.current &&
              next[selfState.current.id] !== selfState.current
            ) {
              next[selfState.current.id] = selfState.current;
              changed = true;
            }
            return changed ? next : prev;
          });

          // 画面共有の静止画プレビューは、後から入室した人にはbroadcast
          // (共有開始時点の一度きり)が届かないため、presenceに乗っている
          // screenPreviewDataUrlから補完する(既に持っていれば上書きしない
          // ・共有中でなければ何もしない)。
          setScreenPreviewImages((prev) => {
            let changed = false;
            const next = { ...prev };
            Object.values(state).forEach((entries) => {
              const p = entries[0] as PlayerState;
              if (p.id === selfId.current) return;
              if (p.sharingScreen && p.screenPreviewDataUrl && !next[p.id]) {
                next[p.id] = p.screenPreviewDataUrl;
                changed = true;
              }
            });
            return changed ? next : prev;
          });
        })
        .on("presence", { event: "leave" }, ({ key }) => {
          // 即座には削除せず、猶予時間(LEAVE_GRACE_MS)を置いてから
          // presenceへ戻ってきていないか再確認する(上のコメント参照)。
          const existingTimer = pendingLeaveTimersRef.current.get(key);
          if (existingTimer) clearTimeout(existingTimer);
          const timer = setTimeout(() => {
            pendingLeaveTimersRef.current.delete(key);
            const latestState = channelRef.current?.presenceState<PlayerState>();
            if (latestState && latestState[key]) {
              // 猶予中に再trackされ、既に在室状況へ戻っていた
              return;
            }
            peerPositionsRef.current.delete(key);
            lastMoveAtRef.current.delete(key);
            setPlayers((prev) => {
              if (!(key in prev)) return prev;
              const copy = { ...prev };
              delete copy[key];
              return copy;
            });
            // 録画開始者が異常切断した場合の保険(2026-10追加)。録画中
            // かどうかはplayers(presence)側のrecordingOnフィールドから
            // 導出しているため、上でその参加者がplayersから消えた時点で
            // recordingOwnerIdは自動的にnullへ戻る(会議室の施錠と同じ
            // 考え方)。ここでは字幕バッファだけ明示的に片付ける。
            if (recordingOwnerIdRef.current === key) {
              setCaptionLines([]);
            }
          }, LEAVE_GRACE_MS);
          pendingLeaveTimersRef.current.set(key, timer);
        })
        .on("broadcast", { event: "move" }, ({ payload }) => {
          const p = payload as PlayerState;
          if (p.id === selfId.current) return;

          // lastMoveAtRef更新・leave猶予タイマー取り消し・補間target更新
          // (2026-11、applyIncomingPositionへ切り出し。処理内容は従来と
          // 同一)。
          applyIncomingPosition(p.id, p.x, p.y);

          // 見た目情報の反映(2026-11、applyIncomingPlayerStateへ切り出し。
          // 比較するフィールド・マージの仕方は従来と同一)。
          applyIncomingPlayerState(p);
        })
        .on("broadcast", { event: "layout-update" }, ({ payload }) => {
          const {
            obstacles: newObstacles,
            meetingZones: newZones,
            warpPoints: newWarpPoints,
          } = payload as {
            obstacles?: Obstacle[];
            meetingZones?: MeetingZone[];
            warpPoints?: WarpPoint[];
          };
          if (newObstacles) setObstacles(newObstacles);
          if (newZones) setMeetingZones(newZones);
          if (newWarpPoints) setWarpPoints(newWarpPoints);
        })
        .on("broadcast", { event: "screen-preview" }, ({ payload }) => {
          const { id, dataUrl } = payload as { id: string; dataUrl: string };
          // Supabase Realtimeのbroadcastはbroadcast:{self:true}を明示
          // しない限り送信者自身には返ってこない(このchannelはconfigで
          // 指定していないため対象外)ため、自分自身の分がここに届くことは
          // 無い。自分の分は送信元(captureFirstFrameのコールバック)で
          // 直接setScreenPreviewImagesしている。
          if (id === selfId.current) return;
          setScreenPreviewImages((prev) => ({ ...prev, [id]: dataUrl }));
        })
        .on("broadcast", { event: "screen-share-claim" }, ({ payload }) => {
          // 画面共有の排他制御(必須機能。startScreenShare参照)。
          // 「同じ会議室」内(=zoneIdが自分が今いる会議室と完全一致する
          // 場合)に厳密に限定する(会議室の外・別の会議室の画面共有には
          // 一切影響しない)。対象内であれば、自分の主張より新しければ
          // (claimedAtを比較、同時刻ならpeerIdの文字列比較でタイブレーク)
          // 受け入れ、自分が共有中であれば強制的にオフにする。
          const { peerId, claimedAt, zoneId } = payload as {
            peerId: string;
            claimedAt: number;
            zoneId: string;
          };
          if (peerId === selfId.current) return;
          if (selfState.current?.meetingZoneId !== zoneId) return;
          const current = activeScreenShareClaimRef.current;
          const isSameZoneClaim = current?.zoneId === zoneId;
          const incomingWins =
            !isSameZoneClaim ||
            !current ||
            claimedAt > current.claimedAt ||
            (claimedAt === current.claimedAt && peerId > current.peerId);
          if (!incomingWins) return;
          activeScreenShareClaimRef.current = { peerId, claimedAt, zoneId };
          if (screenSharingRef.current) stopScreenShare();
        })
        .on("broadcast", { event: "conference-lock-change" }, ({ payload }) => {
          // 会議室の施錠/解錠を、presenceの同期を待たずに即座に反映する
          // (2026-09報告: presence経由だと数百ms〜のラグがあったため)。
          // 正式な状態(誰が施錠者か)はpresence(lockedMeetingZoneId)の
          // ままで、こちらはあくまで見た目を素早く更新するための通知。
          // 実際に施錠できるかどうかの判定(handleLockIconClick)は
          // 引き続きgetConferenceZoneLockerの決定的なロジックで行うため、
          // ここで先取りして反映しても不整合は生まれない(presence側が
          // 追いついた時点で最終的に同じ結論に収束する)。
          const { peerId, lockedMeetingZoneId, lockedMeetingZoneAt } =
            payload as {
              peerId: string;
              lockedMeetingZoneId: string | null;
              lockedMeetingZoneAt?: number;
            };
          if (peerId === selfId.current) return;
          setPlayers((prev) => {
            const current = prev[peerId];
            if (!current) return prev;
            return {
              ...prev,
              [peerId]: { ...current, lockedMeetingZoneId, lockedMeetingZoneAt },
            };
          });
        })
        .on("broadcast", { event: "dm" }, ({ payload }) => {
          const msg = payload as {
            id: string;
            originId: string;
            senderUserId: string;
            recipientUserId: string;
            senderName: string;
            message: string;
            createdAt: string;
            imagePath: string | null;
            thumbnailPath?: string | null;
          };
          const myUserId = authUserIdRef.current;
          // 送信元タブが「自分」かどうかは、認証ユーザーID(senderUserId)
          // ではなくブラウザセッション単位のorigin(selfId)で判定する。
          // 同一アカウントを複数タブ/端末で開いている場合、認証ユーザーIDは
          // 同じでもタブごとに別セッションのため、ユーザーID比較だと
          // 「自分の別タブからの更新」まで誤って自分自身の送信分として
          // 無視してしまっていた(実際にはローカル未反映のため表示が
          // 更新されなくなる不具合の原因)。このタブから送った分は既に
          // ローカルへ反映済みなのでoriginIdが一致すれば無視し、自分宛て
          // でなければ(別の相手同士のDMは同じルームチャンネルに乗って
          // 届くが自分には関係ないので)無視する。
          if (
            msg.originId === selfId.current ||
            msg.recipientUserId !== myUserId
          ) {
            return;
          }
          // 表示中のスレッド宛ての新着なら、届いた時点でのスクロール位置を
          // 見て「既に最下部付近にいたか」を判定し、force-scrollの要否を
          // 決める(state更新・再描画より前に、更新前の位置を見る必要がある)。
          if (selectedPeerUserIdRef.current === msg.senderUserId) {
            const el = dmScrollRef.current;
            dmForceScrollRef.current = el ? isDmScrollNearBottom(el) : true;
          }
          setDmThreads((prev) => ({
            ...prev,
            [msg.senderUserId]: [
              ...(prev[msg.senderUserId] ?? []),
              {
                id: msg.id,
                senderUserId: msg.senderUserId,
                isSelf: false,
                message: msg.message,
                createdAt: msg.createdAt,
                editedAt: null,
                deletedAt: null,
                imagePath: msg.imagePath,
                thumbnailPath: msg.thumbnailPath ?? null,
                reactions: [],
              },
            ],
          }));
          if (selectedPeerUserIdRef.current !== msg.senderUserId) {
            setUnreadFromPeers((prev) => ({
              ...prev,
              [msg.senderUserId]: (prev[msg.senderUserId] ?? 0) + 1,
            }));
          } else {
            // スレッドを開いたまま新着を受け取った場合、既読位置もその場で
            // 更新しておく。これをしないと、後でスレッドを閉じてチャット
            // 一覧を再取得した際に「見たはずの新着」が未読として復活して
            // しまっていた(2026-08-31修正)。
            supabase
              .rpc("mark_chat_thread_read", {
                p_room_id: roomId,
                p_peer_user_id: msg.senderUserId,
              })
              .then(({ error: markError }) => {
                if (markError) {
                  // eslint-disable-next-line no-console
                  console.error("既読位置の保存に失敗しました", markError);
                }
              });
          }
          setChatThreadsRefreshTrigger((n) => n + 1);
        })
        .on("broadcast", { event: "group-dm" }, ({ payload }) => {
          const msg = payload as {
            id: string;
            originId: string;
            groupId: string;
            senderUserId: string;
            senderName: string;
            message: string;
            createdAt: string;
            isSystem?: boolean;
            imagePath?: string | null;
            thumbnailPath?: string | null;
          };
          // broadcast自体はグループメンバー以外にも届くため、自分が
          // そのグループのメンバーかどうかをここで判定して弾く(退出
          // した本人は退出時点でmyGroupIdsRefから削除済みのため、この
          // 判定だけで「退出後は通知が来ない」も自然に満たされる)。
          if (
            msg.originId === selfId.current ||
            !myGroupIdsRef.current.has(msg.groupId)
          ) {
            return;
          }
          // 表示中のスレッド宛ての新着なら、届いた時点でのスクロール位置を
          // 見て「既に最下部付近にいたか」を判定する(DMのdm受信ハンドラと
          // 同じ理由。過去ログを見ている間や通知からのジャンプ直後は、
          // 新着が来ても一番下へ戻さない)。
          if (selectedGroupIdRef.current === msg.groupId) {
            const el = groupScrollRef.current;
            groupForceScrollRef.current = el
              ? isDmScrollNearBottom(el)
              : true;
          }
          setGroupThreads((prev) => ({
            ...prev,
            [msg.groupId]: [
              ...(prev[msg.groupId] ?? []),
              {
                id: msg.id,
                senderUserId: msg.senderUserId,
                senderName: msg.senderName,
                isSelf: false,
                message: msg.message,
                createdAt: msg.createdAt,
                deletedAt: null,
                isSystem: msg.isSystem ?? false,
                imagePath: msg.imagePath ?? null,
                thumbnailPath: msg.thumbnailPath ?? null,
                reactions: [],
              },
            ],
          }));
          // グループを開いたまま新着を受け取った場合も、1対1DMと同じ理由
          // (2026-08-31修正)で既読位置を更新しておく。
          if (selectedGroupIdRef.current === msg.groupId) {
            supabase
              .rpc("mark_chat_group_read", { p_group_id: msg.groupId })
              .then(({ error: markError }) => {
                if (markError) {
                  // eslint-disable-next-line no-console
                  console.error("既読位置の保存に失敗しました", markError);
                }
              });
          }
          setChatThreadsRefreshTrigger((n) => n + 1);
        })
        .on("broadcast", { event: "group-created" }, ({ payload }) => {
          const msg = payload as {
            originId: string;
            groupId: string;
            memberUserIds: string[];
          };
          const myUserId = authUserIdRef.current;
          // broadcast自体は room 内全員に届くため、自分が招待された
          // メンバーに含まれているかどうかをここで判定して弾く
          // (group-dmと同じ考え方)。
          if (
            msg.originId === selfId.current ||
            !myUserId ||
            !msg.memberUserIds.includes(myUserId)
          ) {
            return;
          }
          myGroupIdsRef.current.add(msg.groupId);
          setChatThreadsRefreshTrigger((n) => n + 1);
        })
        .on("broadcast", { event: "group-renamed" }, ({ payload }) => {
          const msg = payload as {
            originId: string;
            groupId: string;
            name: string | null;
          };
          if (
            msg.originId === selfId.current ||
            !myGroupIdsRef.current.has(msg.groupId)
          ) {
            return;
          }
          if (msg.name) {
            setChatThreads((prev) =>
              prev.map((t) =>
                t.isGroup && t.threadId === msg.groupId
                  ? { ...t, threadName: msg.name as string }
                  : t,
              ),
            );
          } else {
            setChatThreadsRefreshTrigger((n) => n + 1);
          }
        })
        .on("broadcast", { event: "dm-edit" }, ({ payload }) => {
          const msg = payload as {
            id: string;
            originId: string;
            senderUserId: string;
            recipientUserId: string;
            message: string;
            editedAt: string;
          };
          const myUserId = authUserIdRef.current;
          // このタブから送った編集は既にローカルへ反映済み(originId一致)。
          // 自分宛てでなければ無視する(上のdmイベントと同じ理由でユーザーID
          // ではなくoriginIdで自分自身の送信分かどうかを判定する)。
          if (
            msg.originId === selfId.current ||
            msg.recipientUserId !== myUserId
          ) {
            return;
          }
          setDmThreads((prev) => ({
            ...prev,
            [msg.senderUserId]: (prev[msg.senderUserId] ?? []).map((m) =>
              m.id === msg.id
                ? { ...m, message: msg.message, editedAt: msg.editedAt }
                : m,
            ),
          }));
        })
        .on("broadcast", { event: "dm-delete" }, ({ payload }) => {
          const msg = payload as {
            id: string;
            originId: string;
            senderUserId: string;
            recipientUserId: string;
            deletedAt: string;
          };
          const myUserId = authUserIdRef.current;
          // 自分の送信分かどうかの判定理由は上のdm/dm-editイベントと同じ。
          if (
            msg.originId === selfId.current ||
            msg.recipientUserId !== myUserId
          ) {
            return;
          }
          setDmThreads((prev) => ({
            ...prev,
            [msg.senderUserId]: (prev[msg.senderUserId] ?? []).filter(
              (m) => m.id !== msg.id,
            ),
          }));
        })
        .on("broadcast", { event: "dm-reaction" }, ({ payload }) => {
          const msg = payload as {
            messageId: string;
            originId: string;
            reactorUserId: string;
            recipientUserId: string;
            emoji: string | null;
          };
          const myUserId = authUserIdRef.current;
          // DMは常に2者間のため、リアクションを付けた本人
          // (reactorUserId)が自分にとっての会話相手=スレッドキーになる
          // (dm/dm-editイベントと同じ判定方法)。
          if (
            msg.originId === selfId.current ||
            msg.recipientUserId !== myUserId
          ) {
            return;
          }
          setDmThreads((prev) => ({
            ...prev,
            [msg.reactorUserId]: (prev[msg.reactorUserId] ?? []).map((m) =>
              m.id !== msg.messageId
                ? m
                : {
                    ...m,
                    reactions: msg.emoji
                      ? [
                          ...m.reactions.filter(
                            (r) => r.userId !== msg.reactorUserId,
                          ),
                          { userId: msg.reactorUserId, emoji: msg.emoji },
                        ]
                      : m.reactions.filter(
                          (r) => r.userId !== msg.reactorUserId,
                        ),
                  },
            ),
          }));
        })
        .on("broadcast", { event: "group-reaction" }, ({ payload }) => {
          const msg = payload as {
            messageId: string;
            originId: string;
            groupId: string;
            reactorUserId: string;
            emoji: string | null;
          };
          if (
            msg.originId === selfId.current ||
            !myGroupIdsRef.current.has(msg.groupId)
          ) {
            return;
          }
          setGroupThreads((prev) => ({
            ...prev,
            [msg.groupId]: (prev[msg.groupId] ?? []).map((m) =>
              m.id !== msg.messageId
                ? m
                : {
                    ...m,
                    reactions: msg.emoji
                      ? [
                          ...m.reactions.filter(
                            (r) => r.userId !== msg.reactorUserId,
                          ),
                          { userId: msg.reactorUserId, emoji: msg.emoji },
                        ]
                      : m.reactions.filter(
                          (r) => r.userId !== msg.reactorUserId,
                        ),
                  },
            ),
          }));
        })
        .on("broadcast", { event: "mention" }, ({ payload }) => {
          const msg = payload as {
            originId: string;
            groupId: string | null;
            everyone: boolean;
            mentionedUserIds: string[];
          };
          const myUserId = authUserIdRef.current;
          if (msg.originId === selfId.current || !myUserId) return;
          const targeted =
            msg.everyone || msg.mentionedUserIds.includes(myUserId);
          if (!targeted) return;
          // 通知本文(送信者名・グループ名等)はローカルで組み立てず、
          // 一覧を丸ごと再取得する(chatThreadsと同じ考え方。1件だけの
          // ためRPC/クエリの負荷は無視できる)。
          setMentionsRefreshTrigger((n) => n + 1);
        })
        .on("broadcast", { event: "caption" }, ({ payload }) => {
          // 字幕(文字起こし結果)の受信。誰かが録画中の間だけ画面に貯めて
          // 表示する。送信者自身の分はstartSpeechRecognition側でローカルに
          // 直接反映済みのため、ここでは受信しても重複しない(broadcastは
          // 送信者自身には返らない)。
          if (recordingOwnerIdRef.current === null) return;
          const msg = payload as {
            id: string;
            senderId: string;
            senderName: string;
            text: string;
            at: number;
          };
          // 応急処置(2026-11追加、根本対策ではない): 字幕はルーム全体の
          // チャンネルに流れるため、これまでゾーンの区別なく誰でも受信
          // できてしまっていた(施錠会議室の中の発言が外にも届く)。
          // 音声・映像の購読対象(eligiblePeerIds、同じ考え方で近接・
          // 施錠会議室/ミーティングエリアの隔離を判定)と同じ相手からの
          // 字幕だけを表示するようにし、改造なしでも読めてしまっていた
          // 状態を塞ぐ。送信者側のクライアントがmeetingZoneIdを偽れば
          // この制限も回避できてしまう点は未解決(サーバー側で検証する
          // 根本対応は別途検討中)。
          if (!eligiblePeerIdsRef.current.includes(msg.senderId)) return;
          // 2026-10報告のバグ修正: 以前はslice(-50)で古い発言を切り捨てて
          // いたため、録画開始者が最後にテキスト保存した際、長めの会議だと
          // 冒頭の発言が欠落してしまっていた。録画中は全件保持し、画面
          // 下部のオーバーレイ表示側だけ直近3件に絞る(JSX側のslice(-3))。
          addCaptionLine(msg);
        })
        .on("broadcast", { event: "force-leave" }, ({ payload }) => {
          const { reason, targetId } = payload as {
            reason?: string;
            targetId?: string;
          };
          // targetIdが指定されている(=特定の参加者だけを退出させる管理者
          // 操作)場合は、自分宛てでなければ無視する。未指定の場合は従来通り
          // プラン変更時と同じくルーム内全員が対象。
          if (targetId && targetId !== selfId.current) return;
          setForceLeaveMessage(
            reason === "admin-kicked"
              ? t("room.kickedByAdmin")
              : reason === "room-changed"
                ? t("room.roomChangedByAdmin")
                : t("room.planChangedByAdmin"),
          );
          setTimeout(() => window.location.reload(), 1500);
        })
        // webrtc-offer/webrtc-answer/webrtc-iceの自前シグナリングは
        // LiveKit移行(Phase2〜4)により不要になったためPhase6で削除した。
        .subscribe(async (status, err) => {
          if (status === "SUBSCRIBED" && selfState.current) {
            // 人数上限チェック(プランごとのルーム定員)。presenceの状態は
            // SUBSCRIBED時点で既にサーバーから受け取っているものを見る。
            // 複数人が全く同時に入室した場合の厳密な排他制御まではできない
            // (クライアント側のベストエフォートな制限)。
            const currentCount = Object.keys(channel.presenceState()).length;
            if (currentCount >= maxPeoplePerRoom) {
              cancelled = true;
              channel.unsubscribe();
              if (channelRef.current === channel) channelRef.current = null;
              setRoomJoinError(
                t("room.roomFull", { max: String(maxPeoplePerRoom) }),
              );
              setJoined(false);
              return;
            }
            // 入室時の初回presence送信も、他の箇所と同じ送信枠でカウント
            // する(2026-11報告のレビューで指摘。以前はここだけchannel.
            // track()を直接呼んでおり、回数制限の対象外になっていた)。
            // この時点ではresetPresenceTrackLimiter()直後で枠は必ず空いて
            // いるため、遅延は発生しない。
            requestPresenceTrack();
          }
          if (
            status === "CHANNEL_ERROR" ||
            status === "TIMED_OUT" ||
            status === "CLOSED"
          ) {
            // このチャンネルインスタンスはもう使えないため、同じインスタンスに
            // 再度subscribe()するのではなく、少し待ってから新しいチャンネルを
            // 作り直して再接続する(同一インスタンスへの2回目のsubscribe()は
            // 「tried to join multiple times」エラーになるため避ける)。
            if (channelRef.current !== channel) return; // すでに別の接続に置き換わっている
            if (reconnectTimer) return; // 予約は1つだけにする
            // presenceの回数制限(クライアントあたり30秒5回)はSupabase側の
            // 公式情報によると接続(WebSocket)単位のため、再接続自体は
            // チャット等を止めないよう通常通り短い待機(1.5秒)で行う
            // (Tech Lead指示、2026-11)。ただし切断理由がこの制限超過
            // だった場合に限り、手元の送信記録(30秒4回の枠)をリセットせず
            // 次の接続にそのまま引き継ぐことで、「超過→切断→再接続→即
            // 超過」のループを防ぐ(新しい接続側は制限が無くても、こちらの
            // 記録上は枠がまだ埋まっているとみなし、自然に数秒〜数十秒分
            // 送信を抑える)。Supabase側のエラー文言が変わった場合に
            // 気付けるよう、検知時はconsoleにログを残す。
            const isPresenceRateLimitError =
              typeof err?.message === "string" &&
              /rate.?limit/i.test(err.message);
            if (isPresenceRateLimitError) {
              console.warn(
                "[presence] rate limit error detected on disconnect, carrying over send history to next connection:",
                err?.message,
              );
            }
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              if (cancelled) return;
              channel.unsubscribe();
              if (isPresenceRateLimitError) {
                // 記録は引き継ぐが(ループ防止)、Supabase側の制限は接続
                // 単位のため、新しい接続での最初の1回(=入室登録)だけは
                // 記録に関わらず即座に送れるようにする(2026-11追加。無いと
                // 入室登録自体が遅延し、管理画面の在室表示から一時的に
                // 消えてしまう)。
                forceNextPresenceTrackRef.current = true;
              } else {
                // 切断前の送信回数を次の接続に持ち越さない(2026-11報告の
                // レビューで指摘。持ち越すと、切断直前に送信が集中していた
                // 場合、再接続後の初回track()が最大30秒近く遅延しうった)。
                resetPresenceTrackLimiter();
              }
              connectChannel();
            }, 1500);
          }
        });
    };

    connectChannel();

    // IndigoPro位置情報WSサーバーへの接続(2026-11追加)。POSITION_TRANSPORT
    // === "indigo"の場合のみ、Supabaseチャンネル(presence・チャット等、
    // 上のconnectChannelで変わらず接続)に加えてこちらも接続する。既定
    // ("supabase")ではこのブロックは一切実行されない。
    if (POSITION_TRANSPORT === "indigo") {
      const indigoClient = createIndigoPositionClient(selfId.current);
      indigoClientRef.current = indigoClient;
      indigoClient.onMove(handleIndigoMove);
      indigoClient.onMoveBatch((entries) => {
        entries.forEach((e) => handleIndigoMove(e.id, e));
      });
      indigoClient.onTerminal((reason) => {
        // 4001(強制切断)・4002(同一ユーザーの新しい接続に取って代わられた)
        // ・4005(不正メッセージ連打)・4004(ルーム拒否)はindigoPositionClient
        // 側で既に自動再接続しない判断をしている(2026-11追加)。
        console.warn(`[indigo] 接続が終了しました(理由: ${reason})`);
        if (reason === "force-disconnected") {
          // 既存のforceLeaveMessage(管理者による強制退出)と同じ見せ方・
          // 同じリロードの流れにする(どちらも「管理者に切断された」という
          // 意味では同じ事象のため)。
          setForceLeaveMessage(t("room.kickedByAdmin"));
          setTimeout(() => window.location.reload(), 1500);
        } else if (reason === "superseded") {
          // 位置情報の同期だけが止まる状態であり、チャット・通話等は
          // Supabase経由で引き続き使えるため、自動リロードはせず手動での
          // 再読み込みを促す(同時に複数のタブ/デバイスから接続した場合に
          // 起こりうる)。
          setIndigoTerminalMessage(
            "別の場所でこのセッションの接続が開始されたため、位置情報の同期を終了しました。引き続きご利用の場合はページを再読み込みしてください。",
          );
        } else {
          // protocol-abuse・room-rejected。バグ・不正な挙動の可能性がある
          // ため、自動再接続はせず再読み込みを促すに留める。
          setIndigoTerminalMessage(
            "位置情報の同期でエラーが発生しました。ページを再読み込みしてください。",
          );
        }
      });
      indigoClient.connect(roomId, getIndigoToken);
    }

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      // 保留中のpresence送信タイマーも、このチャンネルの終了(退室・部屋
      // 切替・アンマウント)と同時に必ず止める(2026-11報告のレビューで
      // 指摘。放置すると、部屋切替後に新しいチャンネルへ向けて意図しない
      // track()が発火することがあった)。
      resetPresenceTrackLimiter();
      pendingLeaveTimersRef.current.forEach((timer) => clearTimeout(timer));
      pendingLeaveTimersRef.current.clear();
      channelRef.current?.unsubscribe();
      channelRef.current = null;
      if (indigoClientRef.current) {
        indigoClientRef.current.disconnect();
        indigoClientRef.current = null;
      }
    };
    // applyIncomingPosition/handleIndigoMove/getIndigoTokenはあえて依存配列
    // に含めない(2026-11)。いずれも内部でrefを読むだけで値をクロージャに
    // 閉じ込めておらず(getIndigoTokenのみroomIdに依存するが、roomIdは
    // 既にこの配列にある)、含めてもこのeffect自体の再トリガーは増えない
    // ため、「切替フラグ未設定なら現状と完全に同じ動作」を保つための
    // 意図的な除外のまま変えていない。
    // requestPresenceTrack/resetPresenceTrackLimiterは依存配列に含めても
    // 実害が無い(どちらもuseCallback(..., [])で参照が不変なため、含めても
    // 再トリガーは発生しない)。
  }, [
    joined,
    roomId,
    maxPeoplePerRoom,
    requestPresenceTrack,
    resetPresenceTrackLimiter,
  ]);

  // ---- 在室状況の自己修復 ----
  // 何らかの理由でpresenceのsync/leaveイベントを取りこぼした場合に備え、
  // 数秒おきに実際の在室状況と突き合わせて、いない人を消す・見えていない人を
  // 追加する。既存の位置情報(broadcastで得た最新の座標)は上書きしない。
  // 「いない」判定は瞬間的な取得タイミングのズレで誤検知することがあるため、
  // 2回連続で確認できてから削除する(1回だけの不在は様子見)。
  //
  // 5人以上が同時に動いているような高負荷時、presenceのスナップショットが
  // 瞬間的に一部欠けることがあり、実際には位置broadcastが届き続けている
  // (=確実に在室している)相手までこの仕組みで誤って消してしまい、
  // 「走行中に相手が一瞬消える」症状の主因と判明した。直近で位置broadcastを
  // 受信している相手は、presence側の欠落に関わらず不在判定から除外する。
  const RECENT_MOVE_GRACE_MS = 4000;
  const suspectedGoneRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!joined) return;
    const interval = setInterval(() => {
      const channel = channelRef.current;
      if (!channel) return;
      const state = channel.presenceState<PlayerState>();
      const presentIds = new Set<string>();
      Object.values(state).forEach((entries) => {
        const p = entries[0] as PlayerState;
        presentIds.add(p.id);
      });

      setPlayers((prev) => {
        let changed = false;
        const next = { ...prev };
        const stillSuspected = new Set<string>();
        const now = Date.now();

        Object.keys(next).forEach((id) => {
          if (id === selfId.current || presentIds.has(id)) return;
          const lastMoveAt = lastMoveAtRef.current.get(id) ?? 0;
          if (now - lastMoveAt < RECENT_MOVE_GRACE_MS) {
            // つい先ほどまで位置broadcastを受信していた = 実際には在室して
            // いるはずなので、presence側の一時的な欠落は無視する。
            return;
          }
          if (suspectedGoneRef.current.has(id)) {
            // 前回に続き2回連続で不在を確認できたので削除する
            delete next[id];
            peerPositionsRef.current.delete(id);
            lastMoveAtRef.current.delete(id);
            changed = true;
          } else {
            // 今回が初めての不在確認。次回も不在なら削除する
            stillSuspected.add(id);
          }
        });
        suspectedGoneRef.current = stillSuspected;

        // 実際には在室しているのに、こちらで把握できていない相手を追加
        Object.values(state).forEach((entries) => {
          const p = entries[0] as PlayerState;
          if (p.id !== selfId.current && !next[p.id]) {
            next[p.id] = p;
            changed = true;
            // 上のpresence syncハンドラと同じ理由で座標を種まきする。
            if (!peerPositionsRef.current.has(p.id)) {
              peerPositionsRef.current.set(p.id, {
                currentX: p.x,
                currentY: p.y,
                targetX: p.x,
                targetY: p.y,
              });
            }
          }
        });

        return changed ? next : prev;
      });
      // 自前WebRTC接続の健全性チェックは、音声・映像・画面共有が全て
      // LiveKit移行(Phase2〜4)したことでPhase6で不要になった
      // (再接続はLiveKitクライアントSDKが自動的に行う)。
    }, 2500);

    return () => clearInterval(interval);
  }, [joined]);

  // ---- メンテナンス監視(強制退出) ----
  // マスターが入室中にメンテナンスをON/OFF切り替えたり、開始/終了時刻を
  // またいだりしても反映されるよう、入室propsのスナップショットに頼らず
  // 一定間隔でapp_settingsの最新値を取り直す。マスター以外が期間内に
  // 入ってしまっている場合は、既存のforce-leave機構(既に用意されている
  // forceLeaveMessage表示→リロード)と同じ見せ方で退出させる。
  //
  // 段階0(docs/realtime-authorization-plan.md 6-2節)の必須更新判定
  // (min_build_generation)も、新しい通信を増やさないためこの同じ
  // 問い合わせに相乗りさせる。列がまだ本番に反映されていない場合、
  // PostgRESTは列を含むselect全体をエラーにして返す(dataがnullになる)
  // ため、その場合はメンテナンス項目だけのselectにフォールバックして
  // メンテナンス検知自体は止めない(縮退運転。設計書6-2節参照)。
  // 直前のポーリングで「必須更新」のメッセージを自分がセットしたかどうか。
  // 条件が外れた時に、メンテナンス等の別のforceLeaveMessageを誤って
  // 消さないよう、自分がセットした場合だけ消すための目印。
  const versionForceMessageActiveRef = useRef(false);
  useEffect(() => {
    if (!joined) return;
    let cancelled = false;
    const checkMaintenance = async () => {
      const { data, error } = await supabase
        .from("app_settings")
        .select(
          "maintenance_enabled, maintenance_starts_at, maintenance_ends_at, min_build_generation",
        )
        .eq("id", "default")
        .maybeSingle();
      let row: {
        maintenance_enabled?: boolean | null;
        maintenance_starts_at?: string | null;
        maintenance_ends_at?: string | null;
        min_build_generation?: number | null;
      } | null = data;
      if (cancelled) return;
      if (error || !row) {
        // eslint-disable-next-line no-console
        console.error(
          "メンテナンス確認の問い合わせに失敗しました" +
            "(min_build_generation列が未反映の可能性があります)。" +
            "メンテナンス項目のみで再試行します。",
          error,
        );
        const fallback = await supabase
          .from("app_settings")
          .select(
            "maintenance_enabled, maintenance_starts_at, maintenance_ends_at",
          )
          .eq("id", "default")
          .maybeSingle();
        if (cancelled) return;
        if (!fallback.data) {
          // eslint-disable-next-line no-console
          console.error(
            "メンテナンス確認のフォールバック問い合わせにも失敗しました",
            fallback.error,
          );
          return;
        }
        row = fallback.data;
      }
      const next: MaintenanceSettings = {
        enabled: row.maintenance_enabled ?? false,
        startsAt: row.maintenance_starts_at ?? null,
        endsAt: row.maintenance_ends_at ?? null,
      };
      setMaintenance(next);
      if (!isMaster && isMaintenanceActive(next)) {
        setForceLeaveMessage(t("room.maintenanceForceLeave"));
        setTimeout(() => window.location.reload(), 1500);
        return;
      }
      // 必須更新の判定(min_build_generation列が取得できた場合のみ)。
      // メンテナンスとは異なり、is_master(運営者)も対象にする
      // (段階7のような全チャンネル切替では運営者の画面も対象外にできない。
      // 設計書6-2節では明記していなかった点のため、実装上の判断として
      // 報告する)。
      const minGeneration = row.min_build_generation;
      if (typeof minGeneration !== "number") return;
      if (BUILD_GENERATION < minGeneration) {
        versionForceMessageActiveRef.current = true;
        if (recordMandatoryReloadAttempt()) {
          setForceLeaveMessage(t("room.versionForceReload"));
          setTimeout(() => window.location.reload(), 1500);
        } else {
          setForceLeaveMessage(t("room.versionManualReloadRequired"));
        }
      } else if (versionForceMessageActiveRef.current) {
        // 条件が外れた(DBの値を下げた等)。自分がセットしたバージョン関連の
        // メッセージだけを消す(メンテナンス等、他の理由のメッセージには
        // 触れない)。
        versionForceMessageActiveRef.current = false;
        setForceLeaveMessage(null);
      }
    };
    checkMaintenance();
    const interval = setInterval(checkMaintenance, 20000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [joined, isMaster, supabase]);

  // ---- 段階0: 入室中はルートレイアウト側のmin_build_generation確認を
  // 止める(上の既存ポーリングに相乗りしているため、二重に問い合わせない)。
  useEffect(() => {
    setInRoomPollingActive(joined);
    return () => setInRoomPollingActive(false);
  }, [joined, setInRoomPollingActive]);

  // ---- ブラウザを閉じる/タブを閉じる際、明示的に退室を通知する ----
  // 何もしないと、Supabase側が「切断された」と気づくまで数十秒かかることがあり、
  // その間は「もう存在しない古い自分」が在室したまま残ってしまう
  // (再度入室すると、実際には1人なのに2人分見えてしまう原因になる)。
  // ページを離れる瞬間にできる範囲でチャンネルの購読を解除し、素早く
  // 「退室」を伝える。ブラウザのクラッシュなど、必ず届くとは限らない点は
  // 限界として残る。
  useEffect(() => {
    if (!joined) return;
    const handleLeave = () => {
      channelRef.current?.unsubscribe();
    };
    window.addEventListener("beforeunload", handleLeave);
    window.addEventListener("pagehide", handleLeave);
    return () => {
      window.removeEventListener("beforeunload", handleLeave);
      window.removeEventListener("pagehide", handleLeave);
    };
  }, [joined]);

  // ---- タブがバックグラウンドから復帰した際、即座に再同期する ----
  // スマホでアプリを切り替えたりロック画面から戻った際、requestAnimationFrameが
  // 一時停止するため、その間の位置更新が相手に届いていないことがある。
  // 復帰した瞬間にpresenceの再trackと最新位置の送信を行い、素早く復旧させる。
  useEffect(() => {
    if (!joined) return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (selfState.current && channelRef.current) {
        requestPresenceTrack();
        if (POSITION_TRANSPORT === "indigo") {
          indigoClientRef.current?.sendMove(
            buildIndigoMovePayload(selfState.current, { t: Date.now() }),
          );
        } else {
          channelRef.current.send({
            type: "broadcast",
            event: "move",
            payload: selfState.current,
          });
        }
      }
      // 非アクティブの間、上の在室状況の自己修復(setInterval)は動き続けて
      // いるが、rAFの停止で自分からの送信も止まっているため、この間に
      // 積み上がった「不在疑い」は根拠が薄い。復帰時にリセットし、直後の
      // 新しいpresence/broadcastで正しく判定し直させる。
      suspectedGoneRef.current = new Set();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [joined]);

  // 「shift+x」で車の表示をON/OFF切り替える。saveSettingsと同じ
  // 「ref更新→setPlayers→channel.track」の3点セットで、自分の画面にも
  // 相手の画面にも即座に反映する。下のキーボード入力effectより先に
  // 定義しておく必要がある(そちらから参照するため)。
  const toggleCar = useCallback(() => {
    if (!selfState.current) return;
    selfState.current.carVisible = !selfState.current.carVisible;
    const updated = selfState.current;
    setPlayers((prev) => ({ ...prev, [updated.id]: { ...updated } }));
    requestPresenceTrack();
  }, []);

  // ---- キーボード入力 ----
  useEffect(() => {
    if (!joined) return;

    // ブラウザ標準のスクロール等を発火させたくないキーの一覧
    const SCROLL_KEYS = new Set([
      "arrowup",
      "arrowdown",
      "arrowleft",
      "arrowright",
      " ", // スペースキー(押しっぱなしでページが下スクロールされるのを防ぐ)
    ]);

    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      // チャット入力(textarea)・表示名等のテキスト入力中はショートカット
      // キーを一切拾わない(INPUTのみのチェックだと、下のgroup chatの
      // textareaで入力中に"x"が車の表示切り替えとして誤発火していた)。
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      const key = e.key.toLowerCase();

      // 矢印キー・スペースキーによる「ページ自体のスクロール」を止める。
      // これを止めないと、アバターの移動と同時にブラウザがヘッダーや
      // サイドバーを含む画面全体をスクロールさせてしまい、
      // レイアウトごと動いて見えてしまう。
      if (SCROLL_KEYS.has(key) || SCROLL_KEYS.has(e.key)) {
        e.preventDefault();
      }

      // 車の表示ON/OFF切り替え(shift+x)。キーリピートで何度も呼ばれない
      // よう、押しっぱなし中の2回目以降(e.repeat)は無視する。
      if (e.shiftKey && key === "x") {
        if (!e.repeat) toggleCar();
        return;
      }

      keysDown.current.add(key);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysDown.current.delete(e.key.toLowerCase());
    };
    // passive: false にしないと preventDefault() が効かないブラウザがあるため明示する
    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [joined, toggleCar]);

  // ---- 移動ループ(requestAnimationFrame) ----
  useEffect(() => {
    if (!joined) return;

    const loop = (time: number) => {
      const dt = Math.min((time - lastFrameTime.current) / 1000, 0.05);
      lastFrameTime.current = time;

      const self = selfState.current;
      if (self) {
        let dx = 0;
        let dy = 0;
        // 2026-10追加: 録画中に会議エリアから出ようとした時の確認ポップ
        // アップが表示されている間は、横方向を含め一切移動できないように
        // する(軸ごとのブロックだけだと壁沿いに横移動できてしまうため)。
        const movementFrozenForExitConfirm =
          recordingOwnerIdRef.current === self.id &&
          showExitZoneWhileRecordingConfirmRef.current;
        // アバターの向き別スプライトのプリロードが終わるまでは、キー/タッチ
        // 操作による移動・向き変更を受け付けない(ローディング画面表示中)。
        if (assetsReadyRef.current && !movementFrozenForExitConfirm) {
          const keys = keysDown.current;
          if (keys.size > 0) {
            // 矢印キー/タッチ操作が入力されたら、ダブルクリック移動中でも
            // 即座にキャンセルして通常操作へ切り替える。
            if (autoMoveTargetRef.current) autoMoveTargetRef.current = null;
            if (keys.has("arrowup") || keys.has("w")) dy -= 1;
            if (keys.has("arrowdown") || keys.has("s")) dy += 1;
            if (keys.has("arrowleft") || keys.has("a")) dx -= 1;
            if (keys.has("arrowright") || keys.has("d")) dx += 1;
          } else if (autoMoveTargetRef.current) {
            // ダブルクリック移動中:目的地への方向ベクトルを求める。
            const target = autoMoveTargetRef.current;
            const toX = target.x - self.x;
            const toY = target.y - self.y;
            const dist = Math.hypot(toX, toY);
            if (dist < 0.5) {
              // 既に目的地とみなせるほど近い(通常はここに来る前に到着処理
              // 済みだが、念のための保険)。
              autoMoveTargetRef.current = null;
            } else {
              dx = toX / dist;
              dy = toY / dist;
            }
          }
        }

        const moving = dx !== 0 || dy !== 0;

        if (moving) {
          const len = Math.hypot(dx, dy) || 1;
          // 車を表示中(shift+x)は移動速度を車種ごとの倍率にする
          // (例: car2はアバター時の2倍)。
          const speed = self.carVisible
            ? MOVE_SPEED *
              getCarMoveSpeedMultiplier(self.carImage || CAR_IMAGES[0])
            : MOVE_SPEED;
          dx = (dx / len) * speed * dt;
          dy = (dy / len) * speed * dt;

          // 車表示中(shift+x)は当たり判定を高さ10px×幅20pxにする
          // (幅は変えない)。アバター表示に戻したら20×20に戻る。
          const halfW = AVATAR_HITBOX_WIDTH / 2;
          const halfH =
            (self.carVisible ? CAR_HITBOX_HEIGHT : AVATAR_HITBOX_HEIGHT) / 2;

          let nextX = Math.min(
            Math.max(self.x + dx, halfW),
            mapSizeRef.current.width - halfW,
          );
          let nextY = Math.min(
            Math.max(self.y + dy, halfH),
            mapSizeRef.current.height - halfH,
          );

          // ダブルクリック移動中は、1フレームの移動量が残り距離より大きい
          // 場合に目的地を通り過ぎてしまわないよう、目的地でクランプする。
          const autoTarget = autoMoveTargetRef.current;
          if (autoTarget) {
            if (dx > 0) nextX = Math.min(nextX, autoTarget.x);
            else if (dx < 0) nextX = Math.max(nextX, autoTarget.x);
            if (dy > 0) nextY = Math.min(nextY, autoTarget.y);
            else if (dy < 0) nextY = Math.max(nextY, autoTarget.y);
          }

          // 障害物との当たり判定(矩形どうし)。X軸・Y軸を別々に判定することで、
          // 障害物に斜めから近づいても壁沿いに滑るように移動できる。
          const blockerX = obstaclesRef.current.find((o) =>
            rectIntersectsObstacle(nextX, self.y, halfW, halfH, o),
          );
          const blockerY = obstaclesRef.current.find((o) =>
            rectIntersectsObstacle(self.x, nextY, halfW, halfH, o),
          );
          let blockedX = !!blockerX;
          let blockedY = !!blockerY;

          // 回転した(斜めの)壁に、真横・真下などの単一方向入力のまま
          // 正面から突き当たると、上のX/Y別判定だけではdx・dyの片方が
          // 常に0のため「壁沿いに滑る」ための反対軸の移動量が生まれず、
          // その場で完全に止まってしまっていた(2026-09報告)。回転した
          // 壁が原因でブロックされている場合は、入力方向を壁の辺の向き
          // (回転角)へ投影し直し、壁沿いにスライドする移動量を試す。
          // スライド後の位置も何かに当たる場合は、元の(壁で止まる)挙動
          // にそのままフォールバックする。
          if (blockedX || blockedY) {
            const rotatedBlocker =
              blockerX && (blockerX.rotation ?? 0) !== 0
                ? blockerX
                : blockerY && (blockerY.rotation ?? 0) !== 0
                  ? blockerY
                  : null;
            if (rotatedBlocker) {
              const rad = ((rotatedBlocker.rotation ?? 0) * Math.PI) / 180;
              const tangentX = Math.cos(rad);
              const tangentY = Math.sin(rad);
              const proj = dx * tangentX + dy * tangentY;
              const slideDx = tangentX * proj;
              const slideDy = tangentY * proj;
              if (slideDx !== 0 || slideDy !== 0) {
                const slideNextX = Math.min(
                  Math.max(self.x + slideDx, halfW),
                  mapSizeRef.current.width - halfW,
                );
                const slideNextY = Math.min(
                  Math.max(self.y + slideDy, halfH),
                  mapSizeRef.current.height - halfH,
                );
                const slideBlocked = obstaclesRef.current.some((o) =>
                  rectIntersectsObstacle(slideNextX, slideNextY, halfW, halfH, o),
                );
                if (!slideBlocked) {
                  nextX = slideNextX;
                  nextY = slideNextY;
                  blockedX = false;
                  blockedY = false;
                }
              }
            }
          }

          // ミーティングエリア(meeting)・会議室(conference)ゾーンの所属・
          // 入室確認・施錠判定。
          // 「所属しているかどうか」は、当たり判定(ゾーンとの矩形の重なり)が
          // 一度でも外れたかどうかで管理する(会議室はinsideConferenceZoneIdsRef、
          // ミーティングエリアはinsideMeetingZoneIdsRef)。以前はself.meetingZoneId
          // (アバター中心点がゾーン内かどうかの点判定、出入り判定effect側で
          // 別途計算)を流用していたが、中心点の境界とアバターの当たり判定
          // (矩形)の境界は一致しないため、退室の過程で「中心点は外に出たが
          // 当たり判定はまだ触れている」という一瞬の状態が生じ、会議室では
          // そこで「未入室なのに接触した」と誤判定されて入室確認ポップアップが
          // 再度出てその場で動けなくなるバグが、ミーティングエリアでは逆に
          // 「境界ぴったりで止まると所属がゆらぎ、外の人の近接円が届いた
          // 瞬間に音声・映像が漏れる」バグがあった(2026-09報告)。当たり判定
          // という単一の基準に統一することでこれを解消する(ミーティング
          // エリアは会議室と違い入室確認・施錠・移動制限を一切持たない。
          // 所属の判定だけをこの当たり判定基準に合わせる)。
          meetingZonesRef.current.forEach((zone) => {
            if (zone.kind !== "conference" && zone.kind !== "meeting") return;

            const touchX = rectIntersectsRect(nextX, self.y, halfW, halfH, zone);
            const touchY = rectIntersectsRect(self.x, nextY, halfW, halfH, zone);
            const touching = touchX || touchY;

            if (zone.kind === "meeting") {
              if (touching) {
                insideMeetingZoneIdsRef.current.add(zone.id);
              } else {
                insideMeetingZoneIdsRef.current.delete(zone.id);
              }
              return;
            }

            const wasInside = insideConferenceZoneIdsRef.current.has(zone.id);

            if (wasInside) {
              // 2026-10追加: 録画開始者は、誤って会議エリアの外に出て録画が
              // 止まってしまう事故を防ぐため、出ようとする移動そのものを
              // 障害物と同様にブロックする(壁沿いに滑る挙動は維持する
              // ため、X/Y軸どちらかがまだ触れていれば止めない)。同時に
              // 確認ポップアップを出す(壁に当たり続けている間、毎フレーム
              // 出し直さないようexitZonePromptShownRefで一度だけにする)。
              // 録画停止処理中(isStoppingRecordingRef、「はい」を選んだ後
              // 含む)は既に退室が確定しているため、ここではブロックしない。
              // 「退室」ボタンによる明示的な退室は別途確認ポップアップで
              // 扱う(handleLeaveRoomButtonClick参照)。
              if (
                self.id === recordingOwnerIdRef.current &&
                touching
              ) {
                // 壁から離れた(=境界を押している最中ではない)ので、次に
                // 当たった時はまた新規の試行としてポップアップを出す。
                exitZonePromptShownRef.current = false;
              } else if (
                self.id === recordingOwnerIdRef.current &&
                !touching &&
                !isStoppingRecordingRef.current
              ) {
                if (!touchX) blockedX = true;
                if (!touchY) blockedY = true;
                if (!exitZonePromptShownRef.current) {
                  exitZonePromptShownRef.current = true;
                  // 「いいえ」が選ばれた時に押し戻す方向(このフレームの移動
                  // 方向の単位ベクトル)を記録しておく。押し戻し自体はここ
                  // では行わない(ポップアップ表示中は移動を全凍結するため、
                  // ここで押し戻しても次フレームで再度境界に押し付けられる)。
                  const dirLen = Math.hypot(dx, dy) || 1;
                  exitBlockDirectionRef.current = {
                    dx: dx / dirLen,
                    dy: dy / dirLen,
                  };
                  setShowExitZoneWhileRecordingConfirm(true);
                }
                return;
              }
              // 入室済み:出る方向には一切制限をかけず、ポップアップも出さない。
              // 当たり判定が完全に外れた時点で退室確定とする。
              if (!touching) {
                insideConferenceZoneIdsRef.current.delete(zone.id);
                // 施錠者本人が退室した場合は自動解錠する。相手にも伝わる
                // よう、下の出入り判定effectのtrack()を待たずここで送る。
                if (self.lockedMeetingZoneId === zone.id) {
                  self.lockedMeetingZoneId = null;
                  requestPresenceTrack();
                }
                // 他の会議室にも所属していなければ、在席ステータスを
                // 自分が設定している値に戻す(タブ非表示による自動離席中
                // への切り替えが並行して起きている場合はそちらを優先し、
                // ここでは上書きしない)。
                if (
                  insideConferenceZoneIdsRef.current.size === 0 &&
                  !autoAwayRef.current
                ) {
                  applyAutoPresenceStatus(manualStatusRef.current);
                }
              }
              return;
            }

            if (!touching) {
              // 当たり判定が完全に外れたら、次に触れた時に再度ポップアップ
              // できるようリセットする。
              dismissedConferenceZonesRef.current.delete(zone.id);
              if (pendingMeetingEntryRef.current?.zoneId === zone.id) {
                pendingMeetingEntryRef.current = null;
                setPendingMeetingEntry(null);
              }
              return;
            }

            const locker = getConferenceZoneLocker(zone.id, playersRef.current);
            const lockedByOther = !!locker && locker.id !== selfId.current;
            const dismissed = dismissedConferenceZonesRef.current.has(zone.id);
            const alreadyPending =
              pendingMeetingEntryRef.current?.zoneId === zone.id;

            // 施錠中・「いいえ」選択済み・確認待ちのいずれでもなければ、
            // 新規の接触(未入室→接触)として入室確認ポップアップを出す。
            if (!lockedByOther && !dismissed && !alreadyPending) {
              pendingMeetingEntryRef.current = { zoneId: zone.id };
              setPendingMeetingEntry({ zoneId: zone.id });
            }
            // 施錠中の場合は入室確認の代わりに警告吹き出しを出す
            // (表示中の再接触は無視し、重複してタイマーを延長しない)。
            if (lockedByOther && !lockedZoneNoticeRef.current) {
              lockedZoneNoticeRef.current = true;
              setLockedZoneNotice(true);
            }
            // 施錠中・確認待ち・拒否済みのいずれの場合も、答えが出るまでは
            // 壁と同様にそれ以上先へは進めないようにする(接触した軸のみ)。
            if (touchX) blockedX = true;
            if (touchY) blockedY = true;
          });

          if (!blockedX) self.x = nextX;
          if (!blockedY) self.y = nextY;

          if (autoTarget) {
            if (self.x === autoTarget.x && self.y === autoTarget.y) {
              // 目的地に到着
              autoMoveTargetRef.current = null;
            } else if (blockedX && blockedY) {
              // 障害物に阻まれてこれ以上進めない場合は、その場で自動移動を
              // 打ち切る(手前で停止したままにする)。
              autoMoveTargetRef.current = null;
            }
          }

          if (Math.abs(dx) > Math.abs(dy)) {
            self.dir = dx > 0 ? "right" : "left";
          } else if (dy !== 0) {
            self.dir = dy > 0 ? "down" : "up";
          }

          if (self.dir !== lastSyncedDirRef.current) {
            lastSyncedDirRef.current = self.dir;
            const dir = self.dir;
            setPlayers((prev) => {
              const current = prev[self.id];
              if (!current || current.dir === dir) return prev;
              return { ...prev, [self.id]: { ...current, dir } };
            });
          }
        }
        self.moving = moving;

        // ワープポイントの出入り判定(2026-09追加)。片方の丸(半径
        // WARP_POINT_RADIUS)の中心から一定距離内に入ったら、同じchannel
        // のもう片方の丸の座標へ瞬間移動する(双方向)。insideWarpIdRefに
        // 「現在重なっている(と扱っている)丸のID」を記録し、それと違う丸に
        // 新しく重なった時だけ発火させる。丸の外に完全に出るとnullに戻る
        // ため、一度出るまでは(移動先の丸に重なったままでも)再発火しない。
        const hitWarp = warpPointsRef.current.find(
          (w) => Math.hypot(self.x - w.x, self.y - w.y) <= WARP_POINT_RADIUS,
        );
        if (!hitWarp) {
          insideWarpIdRef.current = null;
        } else if (hitWarp.id !== insideWarpIdRef.current) {
          const warpDestination = warpPointsRef.current.find(
            (w) => w.channel === hitWarp.channel && w.id !== hitWarp.id,
          );
          if (warpDestination) {
            // テレポート実行(180ms後)までの間、まだ座標は移動元の丸のまま
            // なので、ここではまず移動元の丸のIDを記録して連続発火を防ぐ。
            // 実際に座標が移動先へ切り替わるタイミングで、改めて移動先の
            // 丸のIDに更新する。
            insideWarpIdRef.current = hitWarp.id;
            setWarpFading(true);
            window.setTimeout(() => {
              self.x = warpDestination.x;
              self.y = warpDestination.y;
              justTeleportedRef.current = true;
              insideWarpIdRef.current = warpDestination.id;
              setPlayers((prev) => {
                const current = prev[self.id];
                if (!current) return prev;
                return {
                  ...prev,
                  [self.id]: { ...current, x: self.x, y: self.y },
                };
              });
              requestPresenceTrack();
            }, 180);
            window.setTimeout(() => setWarpFading(false), 500);
          } else {
            // 対になる丸が存在しない(片方だけ設置されている等の異常系)。
            // ワープはしないが、同じ丸に居続ける間は毎フレーム再判定
            // しないよう記録だけしておく。
            insideWarpIdRef.current = hitWarp.id;
          }
        }

        // ミーティングエリアの出入り判定(音声通話の自動接続に使用)。
        // ミーティングエリア(meeting)は、上のforEachで管理している
        // 当たり判定ベースの所属(insideMeetingZoneIdsRef)があればそれを
        // 優先する(中心点の点判定だけだと境界ぴったりで所属がゆらぐため)。
        // それが無ければ(作業エリア・全体アナウンスエリアなど)従来通り
        // 中心点の点判定にフォールバックする。
        // 境界ぴったりでの判定ゆらぎ対策(2026-11)。work/announcementは
        // 当たり判定ベースの補正を持たないため、境界線上でpointZoneIdが
        // 毎フレームin/outを繰り返すと、下のtrack()が無制限に連打され、
        // Supabaseのレート制限(クライアントあたり30秒5回)に抵触していた。
        // 既に居るとみなしているゾーンは、境界をPOINT_ZONE_HYSTERESIS_PX
        // 分広げてから「出た」と判定することで、境界上のジッターを吸収する。
        // ヒステリシスはwork/announcementのみに限定する(meeting/conference
        // はeligiblePeerIds(LiveKitの音声・映像購読範囲)の判定にも
        // self.meetingZoneIdが使われており、この2種のゾーンの判定基準を
        // 変えるとLiveKit側の挙動に影響してしまうため、Tech Lead指示により
        // 従来通り中心点の厳密な境界判定のままにする。meetingは既に
        // stickyMeetingZone(当たり判定ベース)が優先されるため実害はないが、
        // conferenceは従来からpointZoneIdのフォールバックを経由しており、
        // ここでヒステリシスを効かせると退室判定が最大6px遅れてしまう)。
        const POINT_ZONE_HYSTERESIS_PX = 6;
        const stickyPointZone =
          lastPointZoneIdRef.current &&
          meetingZonesRef.current.find(
            (z) =>
              z.id === lastPointZoneIdRef.current &&
              (z.kind === "work" || z.kind === "announcement"),
          );
        const pointZoneId =
          stickyPointZone &&
          isPointInZoneWithMargin(
            self.x,
            self.y,
            stickyPointZone,
            POINT_ZONE_HYSTERESIS_PX,
          )
            ? stickyPointZone.id
            : findMeetingZoneId(self.x, self.y, meetingZonesRef.current);
        lastPointZoneIdRef.current = pointZoneId;
        const stickyMeetingZone = meetingZonesRef.current.find(
          (z) => z.kind === "meeting" && insideMeetingZoneIdsRef.current.has(z.id),
        );
        const zoneId = stickyMeetingZone ? stickyMeetingZone.id : pointZoneId;
        self.meetingZoneId = zoneId;
        if (zoneId !== lastTrackedZoneId.current) {
          lastTrackedZoneId.current = zoneId;
          // 施錠中の会議室からの自動解錠は、当たり判定(矩形の重なり)基準の
          // 退室検知(上のconferenceゾーンのforEach内)で行っている。ここは
          // 中心点ベースの判定で境界の基準が異なるため、解錠処理は持たせない
          // (異常切断時はpresenceのleave検知で自動解錠される)。
          // presence情報も更新しておく(入室直後の相手にも最新状態が伝わるように)
          requestPresenceTrack();
          // 画面共有中に会議室へ入室した場合、その場で改めて排他制御の
          // 主張を送り直す(通常はconfirmMeetingEntry側で行うが、稀に
          // このパスで先にzoneIdが確定した場合の保険。排他制御は会議室
          // =conferenceのみの機能でミーティングエリアには適用しない。
          // 詳細はclaimScreenShareIfSharing参照)。
          if (zoneId && isConferenceZone(zoneId)) {
            claimScreenShareIfSharing(zoneId);
          }
          // 自分自身のplayers[selfId.current]のmeetingZoneIdも更新する。
          // presenceのsyncハンドラは「自分自身の行は上書きしない」設計
          // (移動loop側が正としてローカルのx,y等を上書きされないための
          // もの)のため、track()するだけでは自分のplayers上のエントリの
          // meetingZoneIdは更新されず、eligiblePeerIds側で「自分は今
          // 会議室に入っている」と正しく判定できない(=会議室内にいる
          // 本人視点では、外の人の緑サークルに入ると距離判定にフォール
          // バックして声が漏れて聞こえてしまう)不具合があった
          // (2026-09報告)。
          setPlayers((prev) => {
            const current = prev[self.id];
            if (!current || current.meetingZoneId === zoneId) return prev;
            return { ...prev, [self.id]: { ...current, meetingZoneId: zoneId } };
          });

          // 作業エリアに入った瞬間、音声通話・ビデオ通話・画面共有を
          // 強制的にオフにする(ONへ戻すことは各toggle側のガードで禁止する)。
          const enteredZone = zoneId
            ? meetingZonesRef.current.find((z) => z.id === zoneId)
            : null;
          if (enteredZone?.kind === "work") {
            livekitRoomRef.current?.localParticipant
              .setMicrophoneEnabled(false)
              .catch(() => {});
            setMicEnabled(false);
            self.micOn = false;
            self.announcementOn = false;
            setAnnouncementOn(false);
            setPlayers((prev) => {
              const current = prev[self.id];
              if (!current) return prev;
              return {
                ...prev,
                [self.id]: { ...current, micOn: false, announcementOn: false },
              };
            });
            stopVideoCall();
            stopScreenShare();
          } else if (enteredZone?.kind === "conference" && self.announcementOn) {
            // 2026-09報告: 全体アナウンスONのまま会議室に入れてしまうと、
            // 会議室内の音声が意図せずルーム内全員に届いてしまうため、
            // 会議室に入った瞬間に強制OFFにする(ボタン自体も会議室内は
            // disabledにするが、入室直前にONだった場合の保険として)。
            setAnnouncementFlag(false);
          }
          // 2026-10報告: 録画中に会議室から出ようとした時の確認ポップ
          // アップ・移動ブロックは、この中心点ベースの判定ではなく、下の
          // conferenceゾーンのforEach内(当たり判定ベース、実際に移動を
          // ブロックしている場所と同じ基準)で行う。ここで扱うと基準が
          // ズレて「ポップアップは出たがアバターは既に外に出ている」
          // 不具合になるため(2026-10報告で確認済み)。
        }

        // 自分のアバターの見た目の位置は、Reactのstateを介さずDOM操作で
        // 直接更新する(毎フレーム呼んでも画面全体の再描画が起きない)。
        avatarRefs.current.get(self.id)?.updatePosition(self.x, self.y);

        // マイクの音声が届く範囲の目安の円も、アバターと同じく毎フレーム
        // DOM操作で位置を更新する(Reactのstate経由だと追従が遅れて見える)。
        // アバター画像はAvatar.tsx側でx方向のみ中心揃え、y方向は当たり判定
        // (足元付近を基準。車表示中はCAR_HITBOX_HEIGHT基準)に対して画像を
        // 上へずらして表示しているため、円もAvatar.tsxと同じ計算式で中心を
        // 合わせないと見た目上アバター/車より下にずれる。
        if (proximityCircleRef.current) {
          const displaySize = avatarSizePx ?? AVATAR_RADIUS * 2;
          const hitboxHeight = self.carVisible
            ? CAR_HITBOX_HEIGHT
            : AVATAR_HITBOX_HEIGHT;
          const visualCenterY = self.y + hitboxHeight / 2 - displaySize / 2;
          proximityCircleRef.current.style.transform = `translate(${
            self.x - PROXIMITY_RADIUS
          }px, ${visualCenterY - PROXIMITY_RADIUS}px)`;
        }

        // カメラ(マップ全体の表示位置)もDOM操作で直接更新する。
        // 画面中央に自分を固定し、端では止めてアイコン側が動くようにする。
        // スマホ(画面幅が狭い)場合は少し縮小(ズームアウト)して周囲が見えるようにする。
        // 全体表示(2026-12追加)の間は自分を追いかけず、別に持つ表示位置・
        // 倍率(fullMapCameraRef/fullMapScaleRef)をcomputeFullMapCamera()で
        // 範囲に収め直して使う(JSX側の初期値計算も同じ関数を使う)。
        const viewport = viewportRef.current;
        if (fullMapViewRef.current) {
          const range = getFullMapRange(cameraBoundaryRef.current, mapSizeRef.current);
          const normalScaleForBounds =
            viewport.width > 0 && viewport.width < 640 ? 0.7 : 1;
          const { fitScale, maxScale } = getFullMapScaleBounds(
            range,
            viewport.width,
            viewport.height,
            normalScaleForBounds,
          );
          fullMapScaleRef.current = Math.min(
            Math.max(fullMapScaleRef.current, fitScale),
            maxScale,
          );
          const fullMapCamera = computeFullMapCamera(
            fullMapScaleRef.current,
            fullMapCameraRef.current.x,
            fullMapCameraRef.current.y,
            range,
            viewport.width,
            viewport.height,
          );
          fullMapCameraRef.current = fullMapCamera;
          if (worldRef.current) {
            worldRef.current.style.transform = `scale(${fullMapScaleRef.current}) translate(${-fullMapCamera.x}px, ${-fullMapCamera.y}px)`;
          }
        } else {
          const mapScale = viewport.width > 0 && viewport.width < 640 ? 0.7 : 1;
          const effectiveViewportWidth = viewport.width / mapScale;
          const effectiveViewportHeight = viewport.height / mapScale;
          // カメラ境界(2026-10追加)。設定されていれば、カメラが追従できる
          // 範囲をこの矩形の中だけに制限する(未設定ならmapSize=背景画像
          // 全体がそのまま範囲になる、従来通りの挙動)。ただし、ワープ等で
          // アバター自身がこの矩形の外へ移動した場合にまで境界を適用すると、
          // カメラが追従できずアバターが画面外へ消えてしまう(2026-10報告)。
          // そのため「自分が境界の中(X・Yとも範囲内)にいるかどうか」を見て、
          // 外にいる間はX・Yどちらも一時的にmapSize基準(境界なし)へ
          // フォールバックする(2026-10報告その2: 軸ごとに個別判定すると、
          // 横方向だけ境界の外に出ても縦方向の境界が残ってしまっていた)。
          // 境界内(X・Yとも)へ戻れば自動的にまた境界に縛られる。
          const boundary = cameraBoundaryRef.current;
          const insideBoundary =
            !!boundary &&
            self.x >= boundary.x &&
            self.x <= boundary.x + boundary.width &&
            self.y >= boundary.y &&
            self.y <= boundary.y + boundary.height;
          const cameraMinX = insideBoundary ? boundary!.x : 0;
          const cameraMinY = insideBoundary ? boundary!.y : 0;
          const maxCameraX = Math.max(
            (insideBoundary
              ? boundary!.x + boundary!.width
              : mapSizeRef.current.width) - effectiveViewportWidth,
            cameraMinX,
          );
          const maxCameraY = Math.max(
            (insideBoundary
              ? boundary!.y + boundary!.height
              : mapSizeRef.current.height) - effectiveViewportHeight,
            cameraMinY,
          );
          const cameraX = Math.min(
            Math.max(self.x - effectiveViewportWidth / 2, cameraMinX),
            maxCameraX,
          );
          const cameraY = Math.min(
            Math.max(self.y - effectiveViewportHeight / 2, cameraMinY),
            maxCameraY,
          );
          if (worldRef.current) {
            worldRef.current.style.transform = `scale(${mapScale}) translate(${-cameraX}px, ${-cameraY}px)`;
          }
        }

        // 相手の位置は補間(interpolation)しながら描画する。broadcastで届いた
        // target座標へ、フレームレートに依存しない速度で滑らかに近づけていく。
        const EASE_RATE = 12; // 大きいほど素早くtargetへ追いつく
        const easeFactor = 1 - Math.exp(-EASE_RATE * dt);
        // indigoモード(かつUSE_LEGACY_INTERPOLATIONでない)の場合のみ、
        // 静的なtargetX/Yではなく、直近2点の実測値から求めた速度による
        // 予測位置へ補間する(2026-11追加、updateIndigoPeerMotion参照)。
        // Supabaseモード・legacy切替時はpeerPositionsRef.targetX/Yへそのまま
        // 補間する従来通りの挙動(この分岐に入らない)。
        const usePredictiveInterpolation =
          POSITION_TRANSPORT === "indigo" && !USE_LEGACY_INTERPOLATION;
        const now = Date.now();
        peerPositionsRef.current.forEach((pos, peerId) => {
          let targetX = pos.targetX;
          let targetY = pos.targetY;
          if (usePredictiveInterpolation) {
            const motion = indigoPeerMotionRef.current.get(peerId);
            if (motion) {
              const elapsedSec =
                Math.min(now - motion.receivedAt, motion.predictionCapMs) / 1000;
              targetX = Math.min(
                Math.max(motion.latest.x + motion.vx * elapsedSec, 0),
                mapSizeRef.current.width,
              );
              targetY = Math.min(
                Math.max(motion.latest.y + motion.vy * elapsedSec, 0),
                mapSizeRef.current.height,
              );
            }
          }
          pos.currentX += (targetX - pos.currentX) * easeFactor;
          pos.currentY += (targetY - pos.currentY) * easeFactor;
          avatarRefs.current
            .get(peerId)
            ?.updatePosition(pos.currentX, pos.currentY);

          // 音声・カメラ・画面共有をすべてLiveKit移行した(Phase2〜4)ことで、
          // 「近づいた瞬間にPeerConnectionを作る/離れたら切る」という
          // 自前メッシュ用の即時接続処理はもう不要になった(LiveKitは
          // Room参加時に確立済みの接続に対してsetSubscribedを呼ぶだけで
          // 済み、ICE/DTLSのやり直しが発生しないため、この毎フレーム
          // チェックほどの即時性を保ったまま軽量に行える。実際の購読
          // 切り替えは下のeligibleKey依存effectで行っている)。
        });

        // 動いた時、および「今まさに止まった瞬間」だけ他プレイヤーへブロードキャスト。
        // 止まった瞬間を送らないと、相手の画面では最後に動いていた位置のまま
        // 止まって見えてしまい、キーを離してから反映されるようなラグに感じられる。
        // さらに、静止中でも3秒おきに現在位置を送る(ハートビート)。何らかの
        // 理由で相手に届いていなかった場合でも、数秒以内に自然と復旧するため。
        const justStopped = !moving && wasMovingRef.current;
        if (POSITION_TRANSPORT === "indigo") {
          // indigoモードはSupabase側(下のelse、約70ms=14.3回/秒のまま
          // 無変更)とは独立した送信間隔(既定100ms=10回/秒、lib/
          // positionTransport.tsのMOVE_SEND_INTERVAL_MS、設定ファイルで
          // 変更可能)を使う。向きが変わった瞬間も、定期送信を待たず即座に
          // 送る(2026-11設計レビューの結論)。
          const dirChanged = self.dir !== lastIndigoSentDirRef.current;
          const indigoHeartbeatDue =
            !moving && time - lastMoveSentAt.current >= 3000;
          const indigoIntervalElapsed =
            time - lastMoveSentAt.current >= MOVE_SEND_INTERVAL_MS;
          if (
            (moving && indigoIntervalElapsed) ||
            justStopped ||
            indigoHeartbeatDue ||
            dirChanged
          ) {
            const teleport = justTeleportedRef.current;
            if (teleport) justTeleportedRef.current = false;
            lastIndigoSentDirRef.current = self.dir;
            indigoClientRef.current?.sendMove(
              buildIndigoMovePayload(self, {
                t: time,
                ...(teleport ? { teleport: true } : {}),
              }),
            );
            lastMoveSentAt.current = time;
          }
        } else {
          // 移動中の送信は約14回/秒に間引く(複数人が同時に動いても送信
          // 上限に余裕を持たせ、回線が不安定になって再接続が走るのを
          // 防ぐ)。止まった瞬間だけは間引かずに必ず送る。
          const heartbeatDue = !moving && time - lastMoveSentAt.current >= 3000;
          const intervalElapsed = time - lastMoveSentAt.current >= 70; // 約14回/秒
          if ((moving && intervalElapsed) || justStopped || heartbeatDue) {
            if (channelRef.current) {
              channelRef.current.send({
                type: "broadcast",
                event: "move",
                payload: self,
              });
              lastMoveSentAt.current = time;
            }
          }
        }
        wasMovingRef.current = moving;
      }

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [joined]);

  // ---- 会議室(conference)ゾーンの入室確認・施錠操作 ----
  // 「はい」:接触時点の進行方向(向き)にそのまま30px進んだ位置へ移動する。
  // ゾーンが小さい・斜め接触などでゾーン外へはみ出す場合は、ゾーン内側
  // (当たり判定の半径分の余白を持たせた範囲)にクランプする(Tech Lead確認済み)。
  // (2026-11: 瞬間移動の距離が大きいとの報告を受け、60pxから半分に変更)
  const MEETING_ENTRY_STEP = 30;
  const MEETING_ENTRY_DIRECTION: Record<
    PlayerState["dir"],
    { x: number; y: number }
  > = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };
  const confirmMeetingEntry = useCallback((zoneId: string) => {
    const zone = meetingZonesRef.current.find((z) => z.id === zoneId);
    const self = selfState.current;
    dismissedConferenceZonesRef.current.delete(zoneId);
    pendingMeetingEntryRef.current = null;
    setPendingMeetingEntry(null);
    // ダブルクリック移動中にこのポップアップへ辿り着いた場合、テレポート後も
    // 元の(クリック時点の)目的地へ向かって余計に動き続けてしまうのを防ぐ。
    autoMoveTargetRef.current = null;
    if (!zone || !self) return;
    insideConferenceZoneIdsRef.current.add(zoneId);
    // 会議室入室時は在席ステータスを「取込み中」に自動で切り替える
    // (退室時はmoveLoop側のinsideConferenceZoneIdsRef.deleteの直後で、
    // manualStatusRef.currentへ戻す)。
    applyAutoPresenceStatus("busy");

    const dir = MEETING_ENTRY_DIRECTION[self.dir];
    const halfW = AVATAR_HITBOX_WIDTH / 2;
    const halfH = AVATAR_HITBOX_HEIGHT / 2;
    const rawX = self.x + dir.x * MEETING_ENTRY_STEP;
    const rawY = self.y + dir.y * MEETING_ENTRY_STEP;
    self.x = Math.min(
      Math.max(rawX, zone.x + halfW),
      zone.x + zone.width - halfW,
    );
    self.y = Math.min(
      Math.max(rawY, zone.y + halfH),
      zone.y + zone.height - halfH,
    );

    self.meetingZoneId = zoneId;
    lastTrackedZoneId.current = zoneId;
    // 2026-09報告(バグ修正): 会議室(conference)は常にこの確認ポップアップ
    // 経由でのみ入室するため、移動loop側に用意していた「全体アナウンスON
    // のまま会議室に入ったら強制OFF」の判定(zoneId !== lastTrackedZoneId.
    // current依存)がここでは一度も実行されず、ボタンが無効化されているのに
    // アイコンだけ緑(ON)のまま残ってしまっていた。setAnnouncementFlagは
    // このコールバックより後で定義されており、useCallbackの依存配列に
    // 含めるとTDZエラーになるため、同じ処理をここに直接書く。
    if (self.announcementOn) {
      self.announcementOn = false;
      setAnnouncementOn(false);
      setPlayers((prev) => {
        const current = prev[self.id];
        if (!current) return prev;
        return { ...prev, [self.id]: { ...current, announcementOn: false } };
      });
    }
    requestPresenceTrack();
    // 移動loop側の同種の更新箇所と同じ理由で、自分のplayers上のエントリ
    // にもmeetingZoneIdを反映する(会議室=conferenceは常にこの確認
    // ポップアップ経由で入室するため、ここで反映しないと会議室入室時は
    // 一度もローカルのplayers上のmeetingZoneIdが更新されないままになる)。
    setPlayers((prev) => {
      const current = prev[self.id];
      if (!current) return prev;
      return { ...prev, [self.id]: { ...current, meetingZoneId: zoneId } };
    });
    if (POSITION_TRANSPORT === "indigo") {
      // 会議室入室は30px分の瞬間移動(MEETING_ENTRY_STEP)のため、必ず
      // teleport:trueを付けて送る(サーバー側の速度チェックを正しく
      // バイパスし、ゾーンとの照合で正規の瞬間移動と検証してもらうため)。
      indigoClientRef.current?.sendMove(
        buildIndigoMovePayload(self, { t: Date.now(), teleport: true }),
      );
    } else {
      channelRef.current?.send({
        type: "broadcast",
        event: "move",
        payload: self,
      });
    }
    // 会議室の外で画面共有を開始したまま入室した場合、この時点まで一度も
    // 主張(claim)を送っておらず排他制御に参加できていなかった
    // (2026-09報告)。ここで改めて主張を送り直す。
    claimScreenShareIfSharing(zoneId);
  }, [claimScreenShareIfSharing]);

  // 「いいえ」:このまま当たり判定が外れるまでは再度ポップアップしない。
  const declineMeetingEntry = useCallback((zoneId: string) => {
    dismissedConferenceZonesRef.current.add(zoneId);
    pendingMeetingEntryRef.current = null;
    setPendingMeetingEntry(null);
    // ダブルクリック移動でここへ辿り着いた場合、拒否した後もその場所へ
    // 向かい続けようとして境界に張り付いたままにならないよう、自動移動も
    // 打ち切る。
    autoMoveTargetRef.current = null;
  }, []);

  // 会議室入室確認ポップアップ表示中は、Enterキーでも「はい」と同じ挙動にする。
  useEffect(() => {
    if (!pendingMeetingEntry) return;
    const zoneId = pendingMeetingEntry.zoneId;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        confirmMeetingEntry(zoneId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingMeetingEntry, confirmMeetingEntry]);

  // 会議室(conference)の施錠者を決定的に1人選ぶ。presence反映のラグに
  // より、ほぼ同時に複数人が施錠ボタンを押すと、一時的に複数人の
  // lockedMeetingZoneIdが同じゾーンを指してしまうことがある(2026-09報告
  // のバグ:これにより本来の施錠者以外も解錠できてしまっていた)。
  // 全クライアントが同じ結論に収束するよう、施錠時刻(lockedMeetingZoneAt)
  // が最も早い人を優先し、同時刻ならid昇順というタイブレークで、常に
  // 同じ入力から同じ1人を選ぶ。
  const getConferenceZoneLocker = useCallback(
    (zoneId: string, playersSnapshot: Record<string, PlayerState>) => {
      const claimants = Object.values(playersSnapshot).filter(
        (p) => p.lockedMeetingZoneId === zoneId,
      );
      if (claimants.length <= 1) return claimants[0];
      return claimants.slice().sort((a, b) => {
        const at = a.lockedMeetingZoneAt ?? 0;
        const bt = b.lockedMeetingZoneAt ?? 0;
        if (at !== bt) return at - bt;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })[0];
    },
    [],
  );

  // 鍵アイコン押下:確認ポップアップなしで即座に施錠/解錠を切り替える。
  // 既に自分以外の誰かが施錠している場合のみ、操作不可のエラーを出す。
  // 連打防止(2026-09報告のバグ修正): 短時間に連打すると、自分のtrack()/
  // broadcastが連続して発生し、相手側での反映順序が入れ替わったり
  // 一部を取りこぼしたりして、最終的な状態が食い違うことがあった
  // (相手には施錠中に見えたり解錠中に見えたりがちらつく、その隙に
  // 相手も施錠できてしまう、等)。クールダウン中の連打は無視する。
  const lockClickCooldownRef = useRef(false);
  const handleLockIconClick = useCallback(
    (zoneId: string) => {
      if (lockClickCooldownRef.current) return;
      lockClickCooldownRef.current = true;
      setTimeout(() => {
        lockClickCooldownRef.current = false;
      }, 800);

      const locker = getConferenceZoneLocker(zoneId, playersRef.current);
      if (locker && locker.id !== selfId.current) {
        setLockPermissionError({ zoneId });
        return;
      }

      const self = selfState.current;
      if (!self) return;
      const nowLocking = !locker;
      const lockedMeetingZoneId = nowLocking ? zoneId : null;
      const lockedMeetingZoneAt = nowLocking ? Date.now() : undefined;
      self.lockedMeetingZoneId = lockedMeetingZoneId;
      self.lockedMeetingZoneAt = lockedMeetingZoneAt;
      requestPresenceTrack();
      // presenceの同期を待たず、broadcastで即座に他の参加者へ通知する
      // (2026-09報告: presenceだけだと反映に数百ms〜のラグがあったため)。
      // presence(track)自体も引き続き行い、後から入室した人や、broadcastを
      // 取りこぼした場合の最終的な状態はpresenceを正とする。
      channelRef.current?.send({
        type: "broadcast",
        event: "conference-lock-change",
        payload: { peerId: self.id, lockedMeetingZoneId, lockedMeetingZoneAt },
      });
      // selfState.current(ref)を書き換えただけではReactが再レンダリング
      // しないため、その場で動かなくても南京錠アイコンが即時に表示される
      // よう、players Stateも明示的に更新する。
      setPlayers((prev) => {
        const current = prev[self.id];
        if (!current) return prev;
        return {
          ...prev,
          [self.id]: { ...current, lockedMeetingZoneId, lockedMeetingZoneAt },
        };
      });
    },
    [getConferenceZoneLocker],
  );

  // presence反映のラグにより、ほぼ同時に複数人が施錠してしまった(二重施錠)
  // 場合の自動修復(2026-09報告のバグ修正)。決定的な施錠者判定
  // (getConferenceZoneLocker)で自分が「本当の施錠者」でないと分かった
  // 時点で、自分の施錠状態を即座に解除する。これにより、負けた側の
  // 施錠状態がいつまでも残って本来の施錠者以外も解錠できてしまう不具合を
  // なくし、presenceが同期し次第すぐに全員が同じ1人だけを施錠者とみなす
  // 状態へ収束する。
  useEffect(() => {
    const self = selfState.current;
    if (!self?.lockedMeetingZoneId) return;
    const locker = getConferenceZoneLocker(self.lockedMeetingZoneId, players);
    if (locker?.id === self.id) return;
    self.lockedMeetingZoneId = null;
    self.lockedMeetingZoneAt = undefined;
    requestPresenceTrack();
    setPlayers((prev) => {
      const current = prev[self.id];
      if (!current) return prev;
      return {
        ...prev,
        [self.id]: {
          ...current,
          lockedMeetingZoneId: null,
          lockedMeetingZoneAt: undefined,
        },
      };
    });
  }, [players, getConferenceZoneLocker]);

  // ---- ダブルクリックでのアバター移動 ----
  // クリック位置(画面座標)を、worldRef自身の実測サイズ(mapWidthに対する
  // 拡大率)からマップ座標へ逆算する。worldRefにはscale/カメラ移動の
  // transformが既にかかっているため、getBoundingClientRect()は変換後の
  // 見た目のサイズ・位置をそのまま返してくれる(camera位置を別途持たなくて
  // 済む)。実際の移動処理(経路上の障害物で手前停止・手動操作での
  // キャンセル)はrAFループ側で行う。
  const handleWorldDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // 全体表示(2026-12追加)の間は、地図ダブルクリックでの移動を行わない
      // (遠く離れた場所へ一気にワープしてしまうため)。
      if (fullMapViewRef.current) return;
      // 鍵アイコンなどのボタンをダブルクリックした場合は、その場所への
      // 移動としては扱わない。
      if ((e.target as HTMLElement).closest("button")) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const scale = rect.width / mapSizeRef.current.width;
      if (!scale) return;
      const mapX = (e.clientX - rect.left) / scale;
      const mapY = (e.clientY - rect.top) / scale;
      autoMoveTargetRef.current = {
        x: Math.min(Math.max(mapX, 0), mapSizeRef.current.width),
        y: Math.min(Math.max(mapY, 0), mapSizeRef.current.height),
      };
    },
    [],
  );

  // ---- 全体表示(2026-12追加) ----
  // 入る時:倍率=fitScale、表示位置は範囲の左上を仮置き(computeFullMapCamera
  // が範囲の中央寄せ・収め直しを行うため、次フレームで自動的に正しい位置になる)。
  const handleEnterFullMapView = useCallback(() => {
    const range = getFullMapRange(cameraBoundaryRef.current, mapSizeRef.current);
    const viewport = viewportRef.current;
    const normalScale = viewport.width > 0 && viewport.width < 640 ? 0.7 : 1;
    const { fitScale } = getFullMapScaleBounds(
      range,
      viewport.width,
      viewport.height,
      normalScale,
    );
    fullMapScaleRef.current = fitScale;
    fullMapCameraRef.current = { x: range.x, y: range.y };
    setIsFullMapView(true);
  }, []);

  const handleExitFullMapView = useCallback(() => {
    setIsFullMapView(false);
  }, []);

  // 画面上のある点(screenX, screenY。containerRef基準)を中心に、全体表示の
  // 倍率をfactor倍する。その点の地図上の位置が、拡大・縮小の前後で同じ
  // 画面位置に来るよう表示位置も合わせて動かす(範囲の外に出る分はこの後
  // rAFループ側のcomputeFullMapCameraで収め直される)。
  const zoomFullMapAt = useCallback(
    (factor: number, screenX: number, screenY: number) => {
      const range = getFullMapRange(cameraBoundaryRef.current, mapSizeRef.current);
      const viewport = viewportRef.current;
      const normalScale = viewport.width > 0 && viewport.width < 640 ? 0.7 : 1;
      const { fitScale, maxScale } = getFullMapScaleBounds(
        range,
        viewport.width,
        viewport.height,
        normalScale,
      );
      const prevScale = fullMapScaleRef.current;
      const nextScale = Math.min(Math.max(prevScale * factor, fitScale), maxScale);
      // 画面上の点(screenX, screenY)の、拡大前の地図座標。
      const mapPointX = fullMapCameraRef.current.x + screenX / prevScale;
      const mapPointY = fullMapCameraRef.current.y + screenY / prevScale;
      fullMapScaleRef.current = nextScale;
      fullMapCameraRef.current = {
        x: mapPointX - screenX / nextScale,
        y: mapPointY - screenY / nextScale,
      };
    },
    [],
  );

  // 全体表示の間だけ、containerRef上のドラッグ・なぞる操作で表示位置を
  // 動かす(1本指)。2本指になったら、中心を軸にした拡大・縮小も行う。
  const handleFullMapPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!fullMapViewRef.current) return;
      // マウスの右ボタン・真ん中のボタンでは地図をつかまない(右クリックの
      // メニューなどと、ぶつからないようにするため)。
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (
        (e.target as HTMLElement).closest("button, input, a, textarea, select")
      ) {
        return;
      }
      fullMapPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fullMapPointersRef.current.size === 1) {
        fullMapDragStartRef.current = { x: e.clientX, y: e.clientY };
        fullMapDraggingRef.current = false;
      } else if (fullMapPointersRef.current.size === 2) {
        // 2本目が触れた時点でドラッグ(1本指分)の判定は終える。
        fullMapDragStartRef.current = null;
        const pts = Array.from(fullMapPointersRef.current.values());
        fullMapPinchRef.current = {
          dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
          mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        };
      }
    },
    [],
  );

  const handleFullMapPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!fullMapViewRef.current) return;
      if (!fullMapPointersRef.current.has(e.pointerId)) return;
      fullMapPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (fullMapPointersRef.current.size >= 2) {
        // 2本指:中心を軸に、距離の変化の割合で拡大・縮小。中心の動きで
        // 表示位置も動かす。
        const pts = Array.from(fullMapPointersRef.current.values()).slice(0, 2);
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const rect = e.currentTarget.getBoundingClientRect();
        const prev = fullMapPinchRef.current;
        if (prev && prev.dist > 0 && dist > 0) {
          const scale = fullMapScaleRef.current;
          fullMapCameraRef.current = {
            x: fullMapCameraRef.current.x - (mid.x - prev.mid.x) / scale,
            y: fullMapCameraRef.current.y - (mid.y - prev.mid.y) / scale,
          };
          zoomFullMapAt(
            dist / prev.dist,
            mid.x - rect.left,
            mid.y - rect.top,
          );
        }
        fullMapPinchRef.current = { dist, mid };
        return;
      }

      // 1本指:4px以上動いてから、ドラッグとして表示位置を動かす
      // (軽く押しただけなら、ほかの物が押せるようにするため)。
      const start = fullMapDragStartRef.current;
      if (!start) return;
      if (!fullMapDraggingRef.current) {
        const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
        if (moved < 4) return;
        fullMapDraggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        fullMapDragStartRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      const last = fullMapDragStartRef.current;
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      const scale = fullMapScaleRef.current;
      fullMapCameraRef.current = {
        x: fullMapCameraRef.current.x - dx / scale,
        y: fullMapCameraRef.current.y - dy / scale,
      };
      fullMapDragStartRef.current = { x: e.clientX, y: e.clientY };
    },
    [zoomFullMapAt],
  );

  const handleFullMapPointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      fullMapPointersRef.current.delete(e.pointerId);
      if (fullMapPointersRef.current.size < 2) {
        fullMapPinchRef.current = null;
      }
      if (fullMapPointersRef.current.size === 0) {
        fullMapDragStartRef.current = null;
        fullMapDraggingRef.current = false;
      }
    },
    [],
  );

  // 全体表示の間だけ、containerRef上のホイール操作を受ける。Ctrl押下
  // (タッチパッドの2本指つまむ動きもCtrl+ホイールとして届く)はカーソル
  // 位置を中心にした拡大・縮小、それ以外は表示位置の移動にする。958行目
  // あたりのwindow全体のCtrl+ホイール無効化(ブラウザ自体の拡大縮小防止)
  // はそのまま残り、ここでの処理と両立する(どちらもpreventDefaultする)。
  useEffect(() => {
    if (!isFullMapView) return;
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) {
        const rect = el.getBoundingClientRect();
        zoomFullMapAt(
          Math.exp(-e.deltaY * 0.002),
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
      } else {
        const scale = fullMapScaleRef.current;
        fullMapCameraRef.current = {
          x: fullMapCameraRef.current.x + e.deltaX / scale,
          y: fullMapCameraRef.current.y + e.deltaY / scale,
        };
      }
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [isFullMapView, zoomFullMapAt]);

  // ---- 位置情報をロジック用に低頻度でReactのstateへ同期する ----
  // 見た目の描画はDOM操作で毎フレーム行っているが、近接判定(eligiblePeerIds)
  // などのロジックは`players`のx, yを見て計算しているため、0.2秒おき程度の
  // 頻度でここに反映しておく。毎フレーム同期しないことで再描画の回数を大幅に
  // 減らしつつ、ロジックが極端に古い座標を参照し続けることも防ぐ。
  useEffect(() => {
    if (!joined) return;
    const interval = setInterval(() => {
      setPlayers((prev) => {
        let changed = false;
        const next = { ...prev };

        const self = selfState.current;
        if (self && next[self.id]) {
          const last = lastSelfSyncRef.current;
          if (
            !last ||
            last.x !== self.x ||
            last.y !== self.y ||
            last.dir !== self.dir
          ) {
            lastSelfSyncRef.current = { x: self.x, y: self.y, dir: self.dir };
            next[self.id] = {
              ...next[self.id],
              x: self.x,
              y: self.y,
              dir: self.dir,
            };
            changed = true;
          }
        }

        peerPositionsRef.current.forEach((pos, peerId) => {
          const current = next[peerId];
          if (
            current &&
            (current.x !== pos.targetX || current.y !== pos.targetY)
          ) {
            next[peerId] = { ...current, x: pos.targetX, y: pos.targetY };
            changed = true;
          }
        });

        return changed ? next : prev;
      });
    }, 200);
    return () => clearInterval(interval);
  }, [joined]);

  // ---- 表示領域(ビューポート)のサイズを監視(カメラ追従の計算に使用) ----
  useEffect(() => {
    if (!joined) return;
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const size = { width: el.clientWidth, height: el.clientHeight };
      viewportRef.current = size;
      setViewport(size);
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [joined]);

  // ---- マイクのON/OFF切り替え(LiveKit移行Phase2) ----
  // マイクの取得・送信はlivekitRoomRef(LiveKit)側が担う。ここでは
  // setMicrophoneEnabledの呼び出しとUI状態の同期のみ行う。
  // 2026-09 QA指摘: toggleScreenShare/toggleVideoCallと同じ理由で処理中
  // ガードを追加(高速連打でsetMicrophoneEnabledが二重に走るのを防ぐ)。
  const micToggleInFlightRef = useRef(false);
  const toggleMic = useCallback(async () => {
    if (micToggleInFlightRef.current) return;
    setMicError(null);
    const next = !micEnabled;
    if (next && isInWorkZone()) {
      setMicError(t("mic.disabledInWorkArea"));
      return;
    }
    if (
      next &&
      voiceCallRemainingRef.current !== null &&
      voiceCallRemainingRef.current <= 0
    ) {
      setMicError(t("mic.dailyLimitReached"));
      return;
    }
    const room = livekitRoomRef.current;
    if (!room) {
      setMicError(t("mic.notConnected"));
      return;
    }
    micToggleInFlightRef.current = true;
    try {
      await room.localParticipant.setMicrophoneEnabled(next);
      // 2026-10報告(「マイクオフの状態で録画を開始すると文字起こしが
      // 一切されない(オンのまま録画開始すると100%される)」)の原因が
      // これだった: 以前は`setMicEnabled(next)`を先に呼んでいたため、
      // (録画中なら)micEnabled状態の変化で即座に文字起こしパイプラインの
      // 起動処理が走り、ノイズ抑制フィルターの`applyNoiseFilterProcessor`
      // (トラックを破棄・再生成する処理、結果を待たずに呼んでいた)と
      // 競合していた。文字起こし側がちょうどトラック差し替えの最中に
      // マイクのトラックを取得してしまうと、タップした先が不完全な状態の
      // ままになり音声が一切取り込めなくなる。ノイズ抑制フィルターの適用
      // (トラックの差し替え)が完全に終わるまで待ってから、micEnabled状態
      // を変える(=文字起こし側の起動処理をトリガーする)ようにする。
      if (next) {
        await applyNoiseFilterProcessor(room, noiseFilterEnabledRef.current);
      }
      setMicEnabled(next);
      if (selfState.current) {
        selfState.current.micOn = next;
        requestPresenceTrack();
        // selfState.current(ref)を書き換えただけではReactが再レンダリング
        // しないため、その場で動かなくてもマイクアイコンの表示/非表示が
        // 即時に反映されるよう、players Stateも明示的に更新する。
        const self = selfState.current;
        setPlayers((prev) => {
          const current = prev[self.id];
          if (!current) return prev;
          return { ...prev, [self.id]: { ...current, micOn: next } };
        });
      }
    } catch {
      setMicError(t("mic.permissionDenied"));
    } finally {
      micToggleInFlightRef.current = false;
    }
  }, [micEnabled, isInWorkZone]);

  // ---- 全体アナウンス機能のON/OFF切り替え(2026-09追加) ----
  // 挙動は物理的な「全体アナウンスエリア」(kind: "announcement")と同じ:
  // ONの間にマイクもONであれば、audioEligiblePeerIds側の判定により
  // 距離・エリアに関わらずルーム内全員に音声が届く。ここでは
  // selfState.announcementOnの切り替えとpresence反映のみ行う
  // (マイク自体のON/OFFは別途toggleMicで行う既存の操作のまま)。
  const setAnnouncementFlag = useCallback((next: boolean) => {
    setAnnouncementOn(next);
    if (selfState.current) {
      selfState.current.announcementOn = next;
      requestPresenceTrack();
      const self = selfState.current;
      setPlayers((prev) => {
        const current = prev[self.id];
        if (!current) return prev;
        return { ...prev, [self.id]: { ...current, announcementOn: next } };
      });
    }
  }, []);
  // OFFへの切り替えは即座に反映する。ONへの切り替えだけ、誤操作で
  // ルーム内全員に音声が届いてしまうのを防ぐため確認ポップアップを挟む
  // (実際にONにする処理はconfirmAnnouncementOn側で行う)。
  const handleAnnouncementButtonClick = useCallback(() => {
    if (announcementOn) {
      setAnnouncementFlag(false);
      return;
    }
    if (isInWorkZone()) {
      setMicError(t("mic.disabledInWorkAreaShort"));
      return;
    }
    const zoneId = selfState.current?.meetingZoneId;
    const inConferenceZone =
      !!zoneId &&
      meetingZonesRef.current.find((z) => z.id === zoneId)?.kind ===
        "conference";
    if (inConferenceZone) {
      setMicError(t("mic.disabledInMeetingRoom"));
      return;
    }
    setShowAnnouncementConfirm(true);
  }, [announcementOn, isInWorkZone, setAnnouncementFlag]);
  const confirmAnnouncementOn = useCallback(() => {
    setShowAnnouncementConfirm(false);
    setAnnouncementFlag(true);
  }, [setAnnouncementFlag]);
  const declineAnnouncementOn = useCallback(() => {
    setShowAnnouncementConfirm(false);
  }, []);

  // ---- 文字起こし(字幕)・画面録画機能(2026-10追加、音声認識は同月中に
  // sherpa-onnxへ置き換え) ----
  // 挙動: 誰かが録画を開始している間、マイクONの参加者全員の発言を
  // sherpa-onnx(ReazonSpeechの日本語モデル+Silero VAD、WebAssembly)で
  // 各自のブラウザ内だけで認識し、結果をルーム内全員へ配信する(チャットの
  // メンション通知と同じbroadcastの仕組みを再利用)。受信した字幕(自分の
  // 発言分も含む)は画面下部に一時的に表示し、録画停止時に録画開始者の
  // ローカルへテキストファイルとして保存する(サーバー・DBには一切送らない)。
  //
  // 2026-10報告: 元々はWeb Speech API(webkitSpeechRecognition)で
  // Chrome・Edge標準の音声認識機能を使っていたが、ある時点からGoogleの
  // 音声認識サーバーへの通信が全く成立しなくなり(networkエラー)、
  // 拡張機能・ネットワークを変えても再現し、最終的にブラウザ単体の
  // 検証でも無応答になることを確認した。ブラウザ内蔵のクラウドAPIに
  // 依存する以上、こちら側のコードでは直せない問題と判断し、sherpa-onnx
  // をWebAssemblyでブラウザ内に持ち込み、クラウド通信なしで完結する方式
  // に置き換えた。モデル本体(約175MB)はVercelのデプロイに含めず、
  // Hugging Face上の自分たちのミラーリポジトリ(コミットID固定)から
  // 読み込む(詳細はSHERPA_MODEL_BASE参照)。
  const SHERPA_FILE_NAMES = [
    "sherpa-onnx-wasm-main-vad-asr.wasm",
    "sherpa-onnx-wasm-main-vad-asr.data",
    "sherpa-onnx-wasm-main-vad-asr.js",
  ] as const;
  // おおよそのファイルサイズ(2026-10時点で実測)。複数ファイルの進捗を
  // まとめて1つの%にするための重み付けに使うだけなので、多少のズレは
  // 問題ない。
  const SHERPA_APPROX_SIZES: Record<string, number> = {
    "sherpa-onnx-wasm-main-vad-asr.wasm": 12_898_602,
    "sherpa-onnx-wasm-main-vad-asr.data": 169_824_553,
    "sherpa-onnx-wasm-main-vad-asr.js": 116_826,
  };

  // フェーズ1: バイト列のダウンロードのみ(Module初期化は行わない=CPU・
  // メモリをほぼ使わない)。IndexedDBに断片保存するため、既に完全に
  // ダウンロード済みならネットワークに一切触れずに即座に完了する。
  // ログイン直後の先読みはこの関数だけを呼ぶ(初期化は会議室入室時まで
  // 遅らせる)。
  const prefetchSherpaBytes = useCallback((): Promise<void> => {
    if (sherpaPrefetchPromiseRef.current) {
      return sherpaPrefetchPromiseRef.current;
    }
    setSherpaStatus((prev) => (prev === "idle" ? "downloading" : prev));
    const approxTotal = Object.values(SHERPA_APPROX_SIZES).reduce(
      (a, b) => a + b,
      0,
    );
    const downloadedByFile: Record<string, number> = {};
    const reportProgress = () => {
      const sum = Object.values(downloadedByFile).reduce((a, b) => a + b, 0);
      // ダウンロード自体は全体の0〜90%分とし、残りはModule初期化
      // (sherpaStatus: "initializing")の分として確保する。
      const percent = Math.min(90, Math.floor((sum / approxTotal) * 90));
      setSherpaLoadPercent((prev) => Math.max(prev, percent));
    };
    const promise = (async () => {
      for (const name of SHERPA_FILE_NAMES) {
        await downloadSherpaFileWithResume(
          `${SHERPA_MODEL_BASE}/${name}`,
          (downloaded) => {
            downloadedByFile[name] = downloaded;
            reportProgress();
          },
        );
      }
    })();
    sherpaPrefetchPromiseRef.current = promise;
    promise.then(
      () => {
        setSherpaStatus((prev) => (prev === "downloading" ? "idle" : prev));
      },
      (err) => {
        // eslint-disable-next-line no-console
        console.warn("[sherpa-onnx] バイトのダウンロードに失敗", err);
        setSherpaStatus((prev) => (prev === "downloading" ? "error" : prev));
        sherpaPrefetchPromiseRef.current = null;
      },
    );
    return promise;
  }, []);

  // フェーズ2: ダウンロード済みのバイト列(フェーズ1が未実行・未完了でも
  // ここで待ってから進む)からWASMモジュールを起動し、VAD・認識器を生成
  // する(CPU・メモリを使う重い処理)。会議室入室時・録画ボタンを押した
  // 時にのみ呼ばれる。
  const loadSherpaOnnx = useCallback((): Promise<void> => {
    if (sherpaLoadPromiseRef.current) return sherpaLoadPromiseRef.current;
    const innerPromise = (async () => {
      // 2026-10報告の不具合: このWASMビルドはマルチスレッド版で、起動時に
      // SharedArrayBufferをWorkerへpostMessageする。ページが「クロス
      // オリジン分離」(COOP/COEPヘッダー)されていないとこれが
      // DataCloneErrorで静かに失敗し、onRuntimeInitializedが永遠に
      // 発火せず95%で止まったまま進まなくなる不具合があった。分離されて
      // いないことが分かっている場合は、175MBのダウンロードすら行わず
      // 即座に諦めてブラウザ標準の音声認識にフォールバックする。
      if (
        typeof window !== "undefined" &&
        !(window as any).crossOriginIsolated
      ) {
        throw new Error("not-cross-origin-isolated");
      }
      await prefetchSherpaBytes();
      setSherpaStatus("initializing");
      setSherpaLoadPercent((prev) => Math.max(prev, 95));

      const blobs: Record<string, Blob> = {};
      for (const name of SHERPA_FILE_NAMES) {
        // フェーズ1で既にIndexedDBに完全保存済みのため、ここはネット
        // ワークに触れずIndexedDBから読み出すだけで即座に終わる。
        const blob = await downloadSherpaFileWithResume(
          `${SHERPA_MODEL_BASE}/${name}`,
        );
        blobs[name] = blob;
      }
      // IndexedDBの断片から組み立てた時点のBlobにはtype(MIME)が付いて
      // いないため、fetchした側が正しいContent-Typeを見られるよう明示的に
      // 付け直す(.wasmはWebAssembly.instantiateStreamingがcontent-type
      // をapplication/wasmで厳密にチェックするため、これが無いと非streaming
      // 経路にフォールバックする実装がある)。
      const wasmBlobUrl = URL.createObjectURL(
        new Blob([blobs["sherpa-onnx-wasm-main-vad-asr.wasm"]], {
          type: "application/wasm",
        }),
      );
      const dataBlobUrl = URL.createObjectURL(
        new Blob([blobs["sherpa-onnx-wasm-main-vad-asr.data"]], {
          type: "application/octet-stream",
        }),
      );
      const mainJsBlobUrl = URL.createObjectURL(
        new Blob([blobs["sherpa-onnx-wasm-main-vad-asr.js"]], {
          type: "text/javascript",
        }),
      );
      // 2026-10報告: 一度は専用のWeb Worker内でVAD・認識器を動かす構成
      // (sherpa-worker.js)に変更したが、実際にはこのWASMビルドが内部で
      // 使う「pthread用の子Worker」を、さらにWorkerの中から(入れ子で)
      // 生成する構成がうまく動かず、onRuntimeInitializedが一度も発火せ
      // ずに毎回タイムアウトしてブラウザ標準の音声認識へ無言でフォール
      // バックしていたことが、詳細ログの追加で判明した(=この間の音声
      // 途切れの修正は実質的に何も効いていなかった)。タイムアウトした
      // Workerをterminate()していなかったため、リトライのたびに失敗した
      // Workerが残り続け、CPU・メモリを消費し続けていたと考えられる。
      // メインスレッドで直接動かす構成(以前実際に動作確認済み)に戻し、
      // メインスレッドが固まる問題は「10秒分まとめてから処理する」バッチ
      // 方式(startLocalSpeechPipeline参照)の方で軽減する。
      await new Promise<void>((resolve, reject) => {
        const loadScript = (src: string) =>
          new Promise<void>((res, rej) => {
            const el = document.createElement("script");
            el.src = src;
            el.async = true;
            el.onload = () => res();
            el.onerror = () => rej(new Error(`script load failed: ${src}`));
            document.body.appendChild(el);
          });
        (async () => {
          await loadScript("/sherpa/sherpa-onnx-asr.js");
          await loadScript("/sherpa/sherpa-onnx-vad.js");
          (window as any).Module = {
            locateFile: (path: string) =>
              path.endsWith(".wasm")
                ? wasmBlobUrl
                : path.endsWith(".data")
                  ? dataBlobUrl
                  : path,
            setStatus: () => {},
            onAbort: (reason: unknown) => {
              reject(
                reason instanceof Error ? reason : new Error(String(reason)),
              );
            },
            onRuntimeInitialized: () => {
              try {
                const Module = (window as any).Module;
                sherpaModuleRef.current = Module;
                // 2026-10報告: 既定のminSilenceDuration(0.5秒)だと、話し
                // 言葉の短い息継ぎ・言い回しの間でも区切られてしまい、1文が
                // 複数の断片に分割されて個別に認識される結果、文脈が失われて
                // 精度が落ちる・不自然に途切れて見える問題があった。自然な
                // 間でも区切られにくくするため0.8秒へ延ばす(無音判定自体を
                // 緩めるだけで、録画停止までの猶予期間等とは無関係)。
                // 2026-10-04追記: AudioWorklet化で取り込み自体の欠落は解消
                // したが、朗読テストで一部の発話区間がVADに検出されず
                // (speech-probabilityがthresholdの0.5を越えなかった可能性)
                // 丸ごと認識対象から漏れるケースが残ったため、thresholdを
                // 0.35に下げてVADをより敏感にする(やや小さい声・トーンの
                // 低い発話も拾いやすくする代わりに、誤検出が多少増える
                // トレードオフ)。maxSpeechDurationも、bufferSizeInSeconds
                // (30秒)の範囲内でより長く連続した発話を強制的に区切らずに
                // 済むよう20→29秒に延ばす。
                // 2026-10-05追記(「最初の0.何秒かが絶対に入らない」):
                // minSpeechDuration(既定0.25秒、当初から未変更)は「無音
                // から声に変わった瞬間、本当に発話が始まったとVADが確信
                // するまでに必要な、連続して声らしいと判定された時間」。
                // この確信が得られるまでの区間はセグメントの開始点として
                // 遡って含めてもらえず、実際に話し始めた瞬間からこの時間
                // 分は確実に失われる(thresholdをどれだけ下げても、この
                // 「確信に必要な継続時間」自体は変わらないため解決しない)。
                // 0.1秒に短くし、確信に必要な時間を減らすことで、話し始め
                // の欠落を減らす(誤検出・雑音を拾いやすくなるトレードオフ
                // は多少増えるが、既定の0.25秒より確実に改善するはず)。
                // 2026-10-05さらに追記: 「う」しか入らない(ほぼ全て欠落)
                // との再報告。ノイズ抑制フィルターのおかげで元々のノイズは
                // 少ないとのことなので、誤検出のリスクより欠落を防ぐことを
                // 優先し、より極端な設定にする。windowSize(512サンプル
                // =32ms)が検出の最小単位のため、minSpeechDurationは
                // ほぼその下限(0.03秒)まで下げる。thresholdも0.2まで
                // 下げ、より弱い・小さい声でも「発話」と判定しやすくする。
                // 2026-10-05さらに追記(「たび」のような弱い子音始まりの
                // 語が入りにくい、時々は入る=確率的): thresholdを実用上の
                // 下限付近(0.1)まで下げてみたが、副作用として「話し終えて
                // から5秒前後テロップが出ない」報告が来た。原因は、自前の
                // セグメント切り出し(セクション15)で使っているisDetected()
                // が、感度を上げすぎたことでノイズ・環境音を誤って「発話」
                // と判定しやすくなり、その誤判定が区間の先頭(無音の巻き
                // 戻し=PRE_ROLL_SAMPLESのトリミング停止)を実際より何秒も
                // 早い時点に固定してしまい、区間が無駄に長くなっていた
                // ため(decode自体は速いが、区間に含まれる無音が長いほど
                // 「実際に話してから表示されるまで」の見かけの遅れが増える)。
                // 0.35(元の値)に戻し、誤判定による区間の肥大化を抑える。
                // 2026-10-05さらに追記(「2秒くらいで出るようになった、
                // もっと1秒くらいにして」): カットまでの時間は主に
                // minSilenceDuration(無音と確信するまでの時間)で決まる。
                // 0.8秒→0.5秒に短縮し、表示までの速さを優先する(トレード
                // オフ: 文中の短い息継ぎ・言い回しの間でも区切られやすく
                // なり、1文が複数の断片に分かれて表示される頻度が増える
                // 可能性がある。2026-10-03報告で0.5秒だと断片化しやすい
                // ことが分かっているため、再発したら0.8秒に戻すこと)。
                // 2026-10-06追記(「無音判定をもっと厳しくして無音になった
                // らすぐ切る」): 0.5秒→0.3秒へさらに短縮する。断片化の
                // トレードオフはさらに強まるため、文の途中で区切られる
                // ことが増えたら0.5秒以上へ戻すこと。
                sherpaVadRef.current = (window as any).createVad(Module, {
                  sileroVad: {
                    model: "./silero_vad.onnx",
                    threshold: 0.35,
                    minSilenceDuration: 0.3,
                    minSpeechDuration: 0.03,
                    maxSpeechDuration: 29,
                    windowSize: 512,
                  },
                  tenVad: {
                    model: "",
                    threshold: 0.35,
                    minSilenceDuration: 0.3,
                    minSpeechDuration: 0.03,
                    maxSpeechDuration: 29,
                    windowSize: 256,
                  },
                  sampleRate: 16000,
                  numThreads: 1,
                  provider: "cpu",
                  debug: 0,
                  bufferSizeInSeconds: 30,
                });
                sherpaBufferRef.current = new (window as any).CircularBuffer(
                  30 * 16000,
                  Module,
                );
                sherpaRecognizerRef.current = new (
                  window as any
                ).OfflineRecognizer(
                  {
                    modelConfig: {
                      debug: 0,
                      tokens: "./tokens.txt",
                      transducer: {
                        encoder: "./transducer-encoder.onnx",
                        decoder: "./transducer-decoder.onnx",
                        joiner: "./transducer-joiner.onnx",
                      },
                      modelType: "transducer",
                    },
                    // 2026-10報告(「聞き間違い・欠落が多い」)対応: 既定の
                    // decodingMethod("greedy_search"、各ステップで最も
                    // 確率が高い1候補だけを採用する)から、複数の候補を
                    // 保持して最終的に最も良い系列を選ぶ
                    // "modified_beam_search"へ変更する。ダウンロード容量の
                    // 増加は無く、decode()の計算量が多少増えるだけ(既に
                    // 10秒バッチ処理で頻度を抑えているため許容範囲)。
                    // 効果が無ければdecodingMethodの行を削除(既定の
                    // greedy_searchに戻る)すればよい。
                    decodingMethod: "modified_beam_search",
                    maxActivePaths: 4,
                  },
                  Module,
                );
                resolve();
              } catch (err) {
                reject(err instanceof Error ? err : new Error(String(err)));
              }
            },
          };
          await loadScript(mainJsBlobUrl);
        })().catch(reject);
      });
      setSherpaLoadPercent(100);
    })();
    // 2026-10報告の不具合対応: 何らかの理由でonRuntimeInitializedが
    // 永遠に発火しない場合に備え、タイムアウトで必ず失敗扱いにする
    // (95%で無限に止まったままにならないようにする)。
    const SHERPA_INIT_TIMEOUT_MS = 25000;
    const promise = Promise.race([
      innerPromise,
      new Promise<void>((_, reject) => {
        setTimeout(
          () => reject(new Error("sherpa-onnx init timeout")),
          SHERPA_INIT_TIMEOUT_MS,
        );
      }),
    ]);
    sherpaLoadPromiseRef.current = promise;
    promise.then(
      () => {
        setSherpaStatus("ready");
      },
      (err) => {
        // eslint-disable-next-line no-console
        console.warn("[sherpa-onnx] モデル初期化に失敗", err);
        setSherpaStatus("error");
        // 失敗した場合は次に呼ばれた時に再試行できるようにリセットする。
        sherpaLoadPromiseRef.current = null;
      },
    );
    return promise;
  }, [prefetchSherpaBytes]);

  // 2026-10報告の不具合対応: sherpa-onnxのローカル認識が使えない環境
  // (クロスオリジン分離が無い等)では、以前使っていたブラウザ標準の
  // 音声認識(webkitSpeechRecognition)に自動でフォールバックする。
  // これが無ければ「文字起こしが一切動かない」状態になってしまうため、
  // 最後の手段として残す。
  const webSpeechRecognitionRef = useRef<any>(null);
  // どちらのエンジンが今動いているか("none"=どちらも動いていない)。
  const activeTranscriptionEngineRef = useRef<"sherpa" | "webspeech" | "none">(
    "none",
  );

  const stopWebSpeechFallback = useCallback(() => {
    const recognition = webSpeechRecognitionRef.current;
    if (recognition) {
      // 自動再起動(onend)を止めるため、先にハンドラを外してからstopする。
      recognition.onend = null;
      recognition.onerror = null;
      recognition.onresult = null;
      try {
        recognition.stop();
      } catch {
        // 既に停止している場合などは無視
      }
      webSpeechRecognitionRef.current = null;
    }
  }, []);

  const startWebSpeechFallback = useCallback((): boolean => {
    if (webSpeechRecognitionRef.current) return true;
    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return false;
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "ja-JP";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event: any) => {
      const self = selfState.current;
      if (!self) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) continue;
        const text = (result[0]?.transcript ?? "").trim();
        if (!text) continue;
        const now = Date.now();
        const lastEmitted = lastEmittedTextRef.current;
        if (
          lastEmitted &&
          lastEmitted.text === text &&
          now - lastEmitted.at < 5000
        ) {
          continue;
        }
        lastEmittedTextRef.current = { text, at: now };
        const line = {
          id: `${self.id}-${now}-${i}`,
          senderName: self.name,
          text,
          at: now,
        };
        addCaptionLine(line);
        channelRef.current?.httpSend("caption", {
          id: line.id,
          senderId: self.id,
          senderName: line.senderName,
          text: line.text,
          at: line.at,
        });
      }
    };
    recognition.onerror = (event: any) => {
      // eslint-disable-next-line no-console
      console.warn("[speech-fallback] error", event?.error);
    };
    recognition.onend = () => {
      webSpeechRecognitionRef.current = null;
      // 録画中・マイクONかつ同じ会議室内にいる状態が続いている間は
      // 自動的に再開する(ブラウザ側の都合で無音タイムアウト等により
      // 止まることがあるため)。
      if (
        activeTranscriptionEngineRef.current === "webspeech" &&
        sameConferenceRoomAsRecorderRef.current &&
        micEnabledRef.current
      ) {
        startWebSpeechFallback();
      }
    };
    webSpeechRecognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[speech-fallback] start失敗", err);
      webSpeechRecognitionRef.current = null;
      return false;
    }
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addCaptionLine]);

  const stopLocalSpeechPipeline = useCallback(() => {
    if (activeTranscriptionEngineRef.current === "webspeech") {
      activeTranscriptionEngineRef.current = "none";
      stopWebSpeechFallback();
    }
    if (!sherpaRunningRef.current) return;
    activeTranscriptionEngineRef.current = "none";
    sherpaRunningRef.current = false;
    // 10秒分まとめて送る方式(2026-10追加)のため、停止時にその時点で
    // 溜まっている分を即座に送っておく(自然にたまるのを待つと最大10秒
    // 分の発言が未処理のまま失われてしまうため)。isFinal=trueでVAD内部の
    // 確定待ち区間も強制的に確定させる(呼んだ直後にvad.reset()するため、
    // ここで確定させないと末尾の発話が永久に失われる)。
    sherpaFlushPendingRef.current?.(true);
    sherpaFlushPendingRef.current = null;
    sherpaTrackListenerCleanupRef.current?.();
    sherpaTrackListenerCleanupRef.current = null;
    const workletNode = sherpaWorkletNodeRef.current;
    const source = sherpaSourceNodeRef.current;
    const audioCtx = sherpaAudioContextRef.current;
    if (workletNode) {
      workletNode.port.onmessage = null;
      try {
        workletNode.disconnect();
      } catch {
        // 既に切断済みの場合などは無視
      }
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // 既に切断済みの場合などは無視
      }
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
    // 2026-10報告: micStreamはLiveKitの公開中トラックを共有しているだけ
    // (このトラック自体の所有者はLiveKit側)なので、ここでtrack.stop()
    // すると通話のマイクまで切れてしまう。参照を外すだけにする。
    sherpaMicStreamRef.current = null;
    sherpaWorkletNodeRef.current = null;
    sherpaSourceNodeRef.current = null;
    sherpaAudioContextRef.current = null;
    sherpaVadRef.current?.reset();
    sherpaBufferRef.current?.reset();
  }, [stopWebSpeechFallback]);

  // forceStart: 録画開始者本人がstartRecording()から直接呼ぶ際にtrue。
  // この時点ではまだpresence経由のrecordingOwnerIdが更新されていない
  // (録画中アイコンへの切り替えを文字起こし準備完了まで遅らせるため、
  // わざと先にこちらを呼んでいる。startRecording参照)ため、
  // recordingOwnerIdRef.current===nullのガードだけ迂回する。他の条件
  // (会議室にいるか・マイクONか)はforceStartでも通常通り必須のまま。
  const startLocalSpeechPipeline = useCallback(async (forceStart = false) => {
    if (
      sherpaRunningRef.current ||
      activeTranscriptionEngineRef.current !== "none"
    ) {
      return;
    }
    try {
      await loadSherpaOnnx();
    } catch (err) {
      // sherpa-onnxが使えない場合(クロスオリジン分離が無い・タイムアウト・
      // 初期化エラー等)は、ブラウザ標準の音声認識に自動フォールバックする
      // (2026-10報告: これが無いと文字起こしが完全に止まってしまう)。
      // eslint-disable-next-line no-console
      console.warn(
        "[sherpa-onnx] ローカル認識が使えないためフォールバックします",
        err,
      );
      if (
        !sameConferenceRoomAsRecorderRef.current ||
        !micEnabledRef.current ||
        (!forceStart && recordingOwnerIdRef.current === null)
      ) {
        return;
      }
      const started = startWebSpeechFallback();
      if (started) {
        activeTranscriptionEngineRef.current = "webspeech";
        // sherpa-onnx側はエラー状態のままだが、フォールバックで実際には
        // 動いているため、警告バッジを出し続けないようreadyに戻す。
        setSherpaStatus("ready");
      }
      return;
    }
    // ロード完了を待っている間に状況が変わっている(マイクOFF・会議室
    // 退出・録画停止等)場合は開始しない。
    if (
      !sameConferenceRoomAsRecorderRef.current ||
      !micEnabledRef.current ||
      (!forceStart && recordingOwnerIdRef.current === null)
    ) {
      return;
    }
    const vad = sherpaVadRef.current;
    const buffer = sherpaBufferRef.current;
    const recognizer = sherpaRecognizerRef.current;
    if (!vad || !buffer || !recognizer) return;

    // 2026-10報告: 文字起こし用に独立したgetUserMediaストリームを別途
    // 取得する方式を試したところ、時間が経つにつれて録れる音量が
    // 明確に下がっていく現象が確認された(マイクデバイスへの同時アクセス
    // が2本になることによる、OS/ドライバーレベルでの競合・自動減衰が
    // 疑われる)。LiveKitの公開中トラックを共有する(ネイティブな
    // マイクキャプチャは1本のまま、Web Audio的にソフトウェア上でタップ
    // するだけ)方式に戻す。サンプルレートを16kHzに強制していた点は
    // 既に修正済みなので、その修正だけを活かした状態で再検証する。
    const room = livekitRoomRef.current;
    // 2026-10報告(「文字起こしが時々無音のまま固まる」): ノイズ抑制
    // フィルター(lib/audio/noiseFilterProcessor.ts)がマイクONのたびに
    // MediaStreamTrackを破棄・再生成するため、ここで取得したmicTrackへの
    // 参照は後から無効になることがある。LiveKitのTrackオブジェクト自体
    // (micPublicationTrack)は再生成されず同じインスタンスが使われ続ける
    // ため、こちらを保持してtrackProcessorUpdateイベントを監視し、
    // トラックが入れ替わったタイミングでタップし直す(下記参照)。
    const micPublicationTrack =
      room?.localParticipant.getTrackPublication(Track.Source.Microphone)
        ?.track ?? null;
    const micTrack = micPublicationTrack?.mediaStreamTrack ?? null;
    if (!micTrack) return;
    const micStream = new MediaStream([micTrack]);

    // AudioContextのsampleRateは指定せず、デバイス・ブラウザの既定値の
    // ままにする(通話側のAudioContextと異なるサンプルレートを強制する
    // と、同じマイクデバイスへの同時アクセスでハードウェア・ドライバー
    // レベルの競合が起きやすいため)。16kHzへの変換は既存のdownsample
    // Buffer(純JS)で行う。
    const expectedSampleRate = 16000;
    const audioCtx = new AudioContext();
    let currentSourceNode = audioCtx.createMediaStreamSource(micStream);
    // 2026-10報告(「普通に話すと文字起こしが結構飛んでいる」)対応:
    // ScriptProcessorNode(メインスレッド上で動く、非推奨API)から
    // AudioWorkletNode(専用のオーディオレンダリングスレッド上で動く)へ
    // 変更する。メインスレッドがVAD+decode()で塞がっていても、取り込み
    // 自体はこの専用スレッドで継続されるため欠落しない(詳細は下記
    // worklet.port.onmessage側のコメント参照)。
    await audioCtx.audioWorklet.addModule("/sherpa/mic-capture-worklet.js");
    const workletNode = new AudioWorkletNode(
      audioCtx,
      "mic-capture-processor",
    );

    // 2026-10報告の経緯: 当初は「decode()が重くメインスレッドを塞ぎ、
    // 通話音声が途切れる」という報告を受けて10秒バッチにしていたが、後の
    // 調査で(a)通話音声の途切れ自体は1台のPCで複数アカウントを動かす
    // テスト環境固有の現象で文字起こし機能とは無関係だったこと、
    // (b)マイク取り込み自体をAudioWorkletNode(専用のオーディオ
    // レンダリングスレッド)に移したため、メインスレッドでdecode()が
    // 重くなっても取り込み自体は影響を受けないこと、の2点が判明した。
    // バッチ間隔は実際には「文字起こしの精度」ではなく「結果が表示される
    // までの遅延」にしか影響しないため、リアルタイム字幕(テロップ)表示
    // を追加したこともあり、体感速度を優先してさらに0.25秒へ短縮する
    // (2026-10-05報告「もっと1秒くらいで出るようにして」)。2026-10-06
    // 追記(「無音になったらすぐ切る」)でminSilenceDurationを0.3秒へ
    // 短縮したのに合わせ、カット判定自体をチェックする頻度もさらに
    // 0.1秒へ短縮する(無音と確信してから実際にカットされるまでの
    // ズレを減らす)。
    const FLUSH_INTERVAL_SAMPLES = Math.round(expectedSampleRate * 0.1); // 約0.1秒分
    let pendingChunks: Float32Array[] = [];
    let pendingSamples = 0;
    // 2026-10-05報告対応(「話し始めの0.何秒〜1秒が絶対に入らない」):
    // VAD自身の区間切り出し(front/pop)は、「無音→発話」の切り替わりを
    // 確信するまでの数百ms〜1秒程度を区間の先頭から切り捨ててしまう仕様
    // だった(thresholdやminSpeechDurationをいくら調整しても、この
    // 「確信に必要な時間」自体は解消できない)。ユーザー提案により、VAD
    // 自身の区間切り出しには頼らず、「無音と判定され続けている時間」だけ
    // を区切りのトリガーに使う自前の方式に変更する: 音声は(無音か発話かに
    // 関わらず)常時自前のバッファに積み続け、isDetected()がfalseの状態が
    // minSilenceDuration分続いたらそこでバッファ全体(「確信」前の無音
    // →発話の切り替わり部分も含む)をdecodeしてバッファをリセットする。
    // これにより「発話開始の確信」待ちによる冒頭の欠落が原理上発生しなく
    // なる(確信が得られる前の音声も、単に自前のバッファに残り続けている
    // だけで失われない)。副次効果として、VAD自身のキュー(front/pop)に
    // 依存しなくなったため、同じ音声が2回decodeされる現象(2026-10報告)
    // も原理上起きなくなった(各ウィンドウは必ず1回だけ自前バッファに
    // 積まれ、カット時に一度だけ消費される)。
    let ownSegmentChunks: Float32Array[] = [];
    let ownSegmentSamples = 0;
    let speechSeenInOwnSegment = false;
    let silentSamplesInOwnSegment = 0;
    // VADが「発話」と判定した(detected===true)サンプル数だけを別途数える
    // (2026-10報告: マイクのオン/オフ操作そのもので生じる一瞬のポツッという
    // ノイズをVADが短く「発話」と誤検出し、その前後の無音(プリロール分の
    // 無音含む)ごとdecodeしてしまい、「えっ」「はい」のような実際には
    // 発話していない短い幻聴テキストが出る不具合があった。ownSegmentSamples
    // (無音部分も含む区間全体の長さ)ではなく、実際にdetected=trueだった
    // サンプル数だけで「本当に喋ったか」を判定することで、ノイズの一瞬の
    // 誤検出(数十ms程度)と、実際の発話(通常100ms以上)を区別する)。
    let speechSampleCountInOwnSegment = 0;
    const SILENCE_CUT_SAMPLES = Math.round(
      (vad.config.sileroVad.minSilenceDuration ?? 0.8) * expectedSampleRate,
    );
    const MIN_SPEECH_SAMPLES_TO_DECODE = Math.round(expectedSampleRate * 0.15);
    const MAX_OWN_SEGMENT_SAMPLES = Math.round(
      (vad.config.sileroVad.maxSpeechDuration ?? 29) * expectedSampleRate,
    );
    // まだ発話が一度も検出されていない(無音だけ)間にバッファが伸び続ける
    // のを防ぐため、直前のこの秒数だけを残して古い部分は捨てる(実際に
    // 発話が始まった時、この程度の「無音の尾」が先頭に残っても問題ない)。
    const PRE_ROLL_SAMPLES = expectedSampleRate * 1;

    const concatFloat32 = (chunks: Float32Array[], total: number) => {
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return merged;
    };

    const decodeAndEmit = (samples: Float32Array) => {
      const self = selfState.current;
      if (!self) return;

      const stream = recognizer.createStream();
      stream.acceptWaveform(expectedSampleRate, samples);
      recognizer.decode(stream);
      const result = recognizer.getResult(stream);
      stream.free();
      const text = (result?.text ?? "").trim();
      if (!text) return;

      const now = Date.now();
      const lastEmitted = lastEmittedTextRef.current;
      if (
        lastEmitted &&
        lastEmitted.text === text &&
        now - lastEmitted.at < 5000
      ) {
        return;
      }
      lastEmittedTextRef.current = { text, at: now };
      const line = {
        id: `${self.id}-${now}`,
        senderName: self.name,
        text,
        at: now,
      };
      addCaptionLine(line);
      channelRef.current?.httpSend("caption", {
        id: line.id,
        senderId: self.id,
        senderName: line.senderName,
        text: line.text,
        at: line.at,
      });
    };

    const resetOwnSegment = () => {
      ownSegmentChunks = [];
      ownSegmentSamples = 0;
      speechSeenInOwnSegment = false;
      silentSamplesInOwnSegment = 0;
      speechSampleCountInOwnSegment = 0;
    };

    // force=true(録画停止・マイクオフ等によるパイプライン終了時のみ)は、
    // speechSeenInOwnSegmentがまだfalseでも(=VADが「発話」とまだ確信して
    // いなくても)とにかくdecodeを試す。2026-10報告「文字起こし中にマイク
    // をオフにすると何も表示されない」の原因がこれだった: 話し始めた
    // 直後にマイクがオフになり、VADが確信する前にパイプラインが終了して
    // しまうと、実際には音声が入っていても(speechSeenInOwnSegment=false
    // のまま)何も確定させずに捨てていた。終了時はどうせこれが最後の
    // チャンスなので、空振り(本当に無音だった場合はdecodeAndEmit側で
    // 自然に何も起きない)を気にせず必ず試す。
    // ただし2026-10報告「マイクのオン/オフ操作で『えっ』『はい』のような
    // 存在しない発話が文字起こしされる」の対策として、detected=trueだった
    // サンプル数(speechSampleCountInOwnSegment)がMIN_SPEECH_SAMPLES_TO_DECODE
    // 未満の場合はforceでも常にdecodeをスキップする。本当に無音の区間を
    // decodeに通すと、sherpa-onnx側が無音・雑音から「はい」等の実在しない
    // 短い単語を幻聴することがあるため(force=trueの元々の意図は「確信前の
    // 本物の発話を取りこぼさない」ことであり、「ノイズも含めて必ずdecodeする」
    // ことではなかった)。
    const cutOwnSegmentIfAny = (force = false) => {
      if (
        (!speechSeenInOwnSegment && !force) ||
        ownSegmentSamples === 0 ||
        speechSampleCountInOwnSegment < MIN_SPEECH_SAMPLES_TO_DECODE
      ) {
        resetOwnSegment();
        return;
      }
      const merged = concatFloat32(ownSegmentChunks, ownSegmentSamples);
      resetOwnSegment();
      decodeAndEmit(merged);
    };

    const pushWindowToOwnSegment = (
      windowSamples: Float32Array,
      detected: boolean,
    ) => {
      ownSegmentChunks.push(windowSamples);
      ownSegmentSamples += windowSamples.length;
      if (detected) {
        speechSeenInOwnSegment = true;
        speechSampleCountInOwnSegment += windowSamples.length;
        silentSamplesInOwnSegment = 0;
      } else {
        silentSamplesInOwnSegment += windowSamples.length;
      }

      if (
        speechSeenInOwnSegment &&
        silentSamplesInOwnSegment >= SILENCE_CUT_SAMPLES
      ) {
        cutOwnSegmentIfAny();
        return;
      }
      if (ownSegmentSamples >= MAX_OWN_SEGMENT_SAMPLES) {
        cutOwnSegmentIfAny();
        return;
      }
      if (!speechSeenInOwnSegment && ownSegmentSamples > PRE_ROLL_SAMPLES) {
        const merged = concatFloat32(ownSegmentChunks, ownSegmentSamples);
        const trimmed = merged.slice(merged.length - PRE_ROLL_SAMPLES);
        ownSegmentChunks = [trimmed];
        ownSegmentSamples = trimmed.length;
      }
    };

    // 2026-10報告: vad.flush()が例外を投げて後片付け(呼び出し元の
    // stopLocalSpeechPipeline側のreset等)まで巻き込んでいたregressionを
    // 経験した。この関数のどこで例外が起きても呼び出し元の後片付けを
    // 絶対にブロックしないよう、関数全体をtry/catchで囲む(本体は
    // runFlushへ切り出す)。
    const flushPendingAudio = (isFinal = false) => {
      try {
        runFlush(isFinal);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("[sherpa-onnx] flushPendingAudioに失敗しました", err);
      }
    };
    const runFlush = (isFinal: boolean) => {
      if (pendingSamples > 0) {
        const merged = new Float32Array(pendingSamples);
        let offset = 0;
        for (const chunk of pendingChunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        pendingChunks = [];
        pendingSamples = 0;
        buffer.push(merged);
        while (buffer.size() > vad.config.sileroVad.windowSize) {
          const windowSamples = buffer.get(
            buffer.head(),
            vad.config.sileroVad.windowSize,
          );
          vad.acceptWaveform(windowSamples);
          const detected = vad.isDetected();
          // 2026-10報告(「話し終わっても次の発話が文字起こしされない」)
          // 対応: セグメントの内容自体は自前のバッファ(ownSegmentChunks)
          // を使うが、VAD内部では今まで通り区間が確定するたびに自身の
          // キューへ積み続けている。front/pop で取り出さずに放置すると、
          // このキューが溜まり続けてVAD内部の状態が詰まり、2回目以降の
          // 発話がisDetected()で検出されなくなる(ように見える)不具合が
          // あった。内容は使わないが、キューを空にするためだけに
          // front()+pop()を呼んで必ず消費する。
          while (!vad.isEmpty()) {
            vad.front();
            vad.pop();
          }
          buffer.pop(vad.config.sileroVad.windowSize);
          pushWindowToOwnSegment(windowSamples, detected);
        }
      }
      if (isFinal) {
        // 録画停止時: 無音が十分続くのを待たず、たまっている分をそのまま
        // 確定させる(2026-10報告: 朗読の最後の1行・「停止と同時にマイク
        // をオフにすると直前の発話が途切れる」問題への対応)。自前の
        // バッファ方式になったことで、VAD側の無音確定を待つための
        // 「1秒分の無音を流し込む」トリックは不要になった。
        try {
          cutOwnSegmentIfAny(true);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.warn("[sherpa-onnx] 末尾発話の確定処理に失敗しました", err);
        }
      }
    };
    sherpaFlushPendingRef.current = flushPendingAudio;

    // 2026-10報告(「普通に話すと文字起こしが結構飛んでいる」): VAD+decode()
    // (重いWASM処理)をonaudioprocessコールバックの中で直接呼んでいたため、
    // 自然な会話(10秒の間に区切りが複数回発生し、decode()も複数回走る)
    // だとその間ずっとこのコールバックの呼び出しスタック内で処理が続く
    // ことになり、その間に届いたはずの新しいマイク音声フレームの取り込み
    // 自体が遅延・欠落していた(結果、その間に話した内容がそのまま丸ごと
    // 録れずに「飛ぶ」)。コールバック自身はデータの蓄積だけで即座に
    // returnさせ、重いflush処理はsetTimeoutで次のタスクへ退避することで、
    // 音声コールバックの呼び出し自体を塞がないようにする。
    let flushScheduled = false;
    const scheduleFlush = () => {
      if (flushScheduled) return;
      flushScheduled = true;
      window.setTimeout(() => {
        flushScheduled = false;
        flushPendingAudio();
      }, 0);
    };

    // worklet側は専用スレッドでためたチャンク(Float32Array)をそのまま
    // postMessageしてくるだけ(ダウンサンプリング等の重い処理は持たせず、
    // 単純な蓄積・転送のみにして専用スレッド側の処理を極力軽くしている)。
    // ダウンサンプリング自体は軽い処理なのでメインスレッドで行って問題
    // ない。
    workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const samples = downsampleBuffer(
        e.data,
        audioCtx.sampleRate,
        expectedSampleRate,
      );
      pendingChunks.push(samples);
      pendingSamples += samples.length;
      if (pendingSamples >= FLUSH_INTERVAL_SAMPLES) {
        scheduleFlush();
      }
    };

    currentSourceNode.connect(workletNode);
    // AudioWorkletNodeはScriptProcessorNodeと異なり出力先への接続が無くても
    // 動作するはずだが、一部環境での取り扱いの違いによるリスクを避けるため
    // (旧実装でもdestinationへの接続が必要だった)、無音(gain=0)で
    // destinationへ接続しグラフ上「生きた」状態を保つ。
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    workletNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    // ノイズ抑制フィルターの再適用等でマイクのMediaStreamTrackが入れ替え
    // られた時、古いトラックへの接続(=今後一切データが来なくなる)を
    // 作り直す。
    if (micPublicationTrack) {
      const handleTrackProcessorUpdate = () => {
        const newMediaStreamTrack = micPublicationTrack.mediaStreamTrack;
        if (!newMediaStreamTrack || newMediaStreamTrack === micTrack) return;
        try {
          currentSourceNode.disconnect();
        } catch {
          // 既に切断済みの場合などは無視
        }
        currentSourceNode = audioCtx.createMediaStreamSource(
          new MediaStream([newMediaStreamTrack]),
        );
        currentSourceNode.connect(workletNode);
        sherpaSourceNodeRef.current = currentSourceNode;
      };
      micPublicationTrack.on(
        TrackEvent.TrackProcessorUpdate,
        handleTrackProcessorUpdate,
      );
      sherpaTrackListenerCleanupRef.current = () => {
        micPublicationTrack.off(
          TrackEvent.TrackProcessorUpdate,
          handleTrackProcessorUpdate,
        );
      };
    }

    sherpaMicStreamRef.current = micStream;
    sherpaAudioContextRef.current = audioCtx;
    sherpaSourceNodeRef.current = currentSourceNode;
    sherpaWorkletNodeRef.current = workletNode;
    sherpaRunningRef.current = true;
    activeTranscriptionEngineRef.current = "sherpa";
  }, [loadSherpaOnnx, addCaptionLine, startWebSpeechFallback]);

  // 2026-10報告のバグ修正: 録画中かどうかだけで文字起こしの対象にして
  // いたため、会議室の外にいる人(マイクONで近接通話中の人など)の声まで
  // 拾って文字起こししてしまっていた。録画は会議室内でしか開始できない
  // ため、「自分が今会議室(conference)ゾーンにいるかどうか」もあわせて
  // 見るようにし、会議室の外にいる人を対象から外す。
  //
  // 2026-10報告の追加修正: 一度は「録画開始者と全く同じゾーンIDか」まで
  // 照合する実装にしていたが、録画開始者側のplayers上のmeetingZoneIdが
  // 必ずしも即座に反映されるとは限らず、自分自身の発言まで対象から
  // 外れて文字起こしが一切保存されなくなる回帰を起こした。
  //
  // 2026-10報告(再発): self自身のゾーンをplayers(React state)経由だけで
  // 見るよう直したつもりだったが、それでも繰り返し録画のテストをする
  // うちに保存されなくなる事例が再発した。players上のmeetingZoneIdの
  // 反映タイミングに依存するのをやめ、以下の2点でさらに頑健にする。
  // (1) 自分が録画開始者本人の場合は、録画自体が会議室内でしか開始
  //     できない以上「今会議室にいる」ことが保証されているため、ゾーン
  //     判定を介さず常に対象にする。
  // (2) 他の参加者については、反映ラグの影響を受けにくいよう、React
  //     state(players)とローカルref(selfState、位置ループで毎フレーム
  //     直接更新される)の両方を見て、どちらかがconferenceゾーンを示して
  //     いれば対象にする。
  const isZoneConference = useCallback((zoneId: string | null | undefined) => {
    if (!zoneId) return false;
    return (
      meetingZonesRef.current.find((z) => z.id === zoneId)?.kind ===
      "conference"
    );
  }, []);
  const sameConferenceRoomAsRecorder =
    recordingOwnerId === selfId.current ||
    isZoneConference(players[selfId.current]?.meetingZoneId) ||
    isZoneConference(selfState.current?.meetingZoneId);
  const sameConferenceRoomAsRecorderRef = useRef(false);
  useEffect(() => {
    sameConferenceRoomAsRecorderRef.current = sameConferenceRoomAsRecorder;
  }, [sameConferenceRoomAsRecorder]);

  // ログイン(入室)後、ページ表示が落ち着いたタイミングで、モデルの
  // バイト列だけを低優先度で裏から先読みしておく(2026-10報告の要望)。
  // WASMの起動・VAD・認識器の生成(CPUやメモリを使う処理)はまだ行わない
  // ため、会議室を一度も使わない人のPCを重くすることはない。スマホ・
  // データセーバーONの回線では、利用者が意図しない通信量を消費しない
  // よう、この時点での先読みは行わない(会議室に入った時・録画ボタンを
  // 押した時には、どちらの場合も行う)。
  useEffect(() => {
    if (!joined) return;
    if (!isSpeechRecognitionSupported()) return;
    if (!shouldAutoPrefetchSherpaOnLogin()) return;
    runSherpaPrefetchWhenIdle(() => {
      prefetchSherpaBytes().catch(() => {});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);

  // 会議室(conference)に入った時点で、モデルの初期化(WASM起動・VAD・
  // 認識器の生成)まで行っておく。録画ボタンを押した瞬間に初期化を待たせ
  // ないため。バイト列が上の先読みで既に揃っていれば、ここでのネット
  // ワーク通信は発生しない。スマホ・データセーバーONの回線でも、会議室に
  // 入った=利用意図があるとみなしここは常に行う。
  useEffect(() => {
    if (!sameConferenceRoomAsRecorder) return;
    if (!isSpeechRecognitionSupported()) return;
    loadSherpaOnnx().catch(() => {});
  }, [sameConferenceRoomAsRecorder, loadSherpaOnnx]);

  // 録画中かどうか/マイクONの組み合わせが変わるたびに認識の開始・停止を
  // 行う(録画していない・マイクOFF・会議室が違うのいずれかなら停止)。
  // 2026-10報告のバグ修正: `sameConferenceRoomAsRecorder`は「録画開始者と
  // 同じ会議室にいるか」の判定だが、他参加者側の条件(isZoneConference)は
  // 録画中かどうかに関係なく「今conference系ゾーンにいるか」だけで真に
  // なってしまうため、録画していない時でも(会議室にいてマイクONなら)
  // 認識パイプラインが動き続けてしまっていた。その結果、録画停止後〜次の
  // 録画開始までの間のつぶやきがcaptionLinesに積まれ、次の録画の文字起こし
  // の先頭に紛れ込むバグになっていた(「2回目の録画で前回の内容が混ざる」
  // 報告)。`recordingOwnerId !== null`(=誰かが実際に録画中)を明示的に
  // 条件へ追加し、録画中でない間は確実にパイプラインを止める。
  useEffect(() => {
    if (sameConferenceRoomAsRecorder && micEnabled && recordingOwnerId !== null) {
      void startLocalSpeechPipeline();
    } else {
      stopLocalSpeechPipeline();
    }
  }, [
    sameConferenceRoomAsRecorder,
    micEnabled,
    recordingOwnerId,
    startLocalSpeechPipeline,
    stopLocalSpeechPipeline,
  ]);

  // 録画が終わった(誰も録画していない状態に戻った)ら、字幕バッファを
  // 空にする。録画開始者自身はrecorder.onstop内でsaveCaptionsLocally
  // 呼び出し後に明示的に空にしているが、他の参加者はこのeffect経由で
  // まとめて片付く。
  // 2026-10報告のバグ修正: 録画停止の猶予期間(stopRecording)では、
  // 2段階目に入った時点(=実際に動画を確定・保存する数秒前)で
  // recordingOn=falseにしてrecordingOwnerIdをnullにしている。この
  // effectは依存配列がrecordingOwnerIdだけだったため、録画開始者自身の
  // 画面でもこの時点で即座に字幕バッファが空にされてしまい、その後
  // recorder.onstop内で実行されるsaveCaptionsLocally()が「0件」を
  // 保存しようとして何も保存されない(=動画は保存されるのにテキストが
  // 保存されない)不具合になっていた。録画停止処理中(isStoppingRecording)
  // の間はこのeffectでの自動クリアを見送り、onstop側の保存後のクリアに
  // 委ねるようにする。
  useEffect(() => {
    if (recordingOwnerId === null && !isStoppingRecordingRef.current) {
      setCaptionLines([]);
    }
  }, [recordingOwnerId]);

  // 字幕テキストをローカルのテキストファイルとして保存する(ダウンロード
  // フォルダへ。サーバー・DBには一切送らない)。keepUrl=trueはページ離脱
  // 処理中(beforeunload/pagehide)からの呼び出し用(downloadBlob参照)。
  const saveCaptionsLocally = useCallback((keepUrl = false) => {
    // 自分・相手それぞれの発言はネットワーク到着順にバッファへ積まれて
    // おり、話した順と一致しない場合がある(2026-10報告)ため、保存前に
    // 発言時刻(at)で時系列順に並べ直す。
    const lines = captionLinesRef.current.slice().sort((a, b) => a.at - b.at);
    if (lines.length === 0) return;
    const body = lines
      .map((l) => {
        const d = new Date(l.at);
        const hh = String(d.getHours()).padStart(2, "0");
        const mm = String(d.getMinutes()).padStart(2, "0");
        const ss = String(d.getSeconds()).padStart(2, "0");
        return `[${hh}:${mm}:${ss}] ${l.senderName}: ${l.text}`;
      })
      .join("\n");
    const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
    downloadBlob(blob, `transcript-${formatSaveStamp()}.txt`, keepUrl);
  }, []);

  // ---- 画面録画の開始/停止(2026-10追加) ----
  // 開始時はgetDisplayMedia(画面・タブ・ウィンドウを選択)の映像トラックと、
  // その音声(共有時に「音声を共有」を選んだ場合)+自分のマイクをWeb Audio
  // APIで1本にミックスした音声トラックを合成し、MediaRecorderで録画する。
  // 停止時に動画ファイル→文字起こしテキストの順でローカル保存し、ルーム
  // 全員へ録画終了を配信してロックを解除する。
  const cleanupRecordingResources = useCallback(() => {
    recordingTracksRef.current.forEach((t) => {
      try {
        t.stop();
      } catch {
        // 既に停止済みの場合などは無視
      }
    });
    recordingTracksRef.current = [];
    const audioContext = recordingAudioContextRef.current;
    if (audioContext) {
      audioContext.close().catch(() => {});
      recordingAudioContextRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  const startRecording = useCallback(async () => {
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      // 2026-10報告(「一度文字起こしが保存されないことがあると、その後も
      // されない」)の調査で、ここが独立した`getUserMedia({audio:true})`を
      // 録画ごとに新規取得していたことが根本原因だと判明した。LiveKitの
      // マイクキャプチャ(文字起こしパイプラインが横取りしているのと同じ
      // トラック)と、この独立取得が同じ物理マイクデバイスへ同時アクセス
      // する回数が録画を繰り返すたびに積み重なり、ある時点でOS/ドライバー
      // レベルの競合により入力が無音化(以降の録画も含め恒久的に)して
      // いた(2026-10の別報告「マイクを2本持つと音量が下がる」と同じ系統
      // の問題)。LiveKitの公開中トラックを共有してWeb Audio的にタップする
      // 方式(文字起こしパイプラインと同じ考え方)に変更し、独立取得を
      // やめる。
      const liveKitMicTrack =
        livekitRoomRef.current?.localParticipant.getTrackPublication(
          Track.Source.Microphone,
        )?.track?.mediaStreamTrack ?? null;

      const audioContext = new AudioContext();
      const destination = audioContext.createMediaStreamDestination();
      if (displayStream.getAudioTracks().length > 0) {
        audioContext
          .createMediaStreamSource(
            new MediaStream(displayStream.getAudioTracks()),
          )
          .connect(destination);
      }
      if (liveKitMicTrack) {
        audioContext
          .createMediaStreamSource(new MediaStream([liveKitMicTrack]))
          .connect(destination);
      }
      recordingAudioContextRef.current = audioContext;
      // liveKitMicTrackはLiveKit側が所有するトラックを共有しているだけ
      // なので、cleanupRecordingResources()で.stop()してしまうと通話の
      // マイクまで切れてしまう。停止対象にはdisplayStreamのトラックのみ
      // を含める。
      recordingTracksRef.current = [...displayStream.getTracks()];

      const combinedStream = new MediaStream([
        ...displayStream.getVideoTracks(),
        ...destination.stream.getAudioTracks(),
      ]);

      const candidateMimeTypes = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ];
      const mimeType = candidateMimeTypes.find((t) =>
        (window as any).MediaRecorder?.isTypeSupported?.(t),
      );
      const recorder = new MediaRecorder(
        combinedStream,
        mimeType ? { mimeType } : undefined,
      );
      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };
      recorder.onstop = () => {
        // 1. 動画データをローカルへ保存
        const blob = new Blob(recordedChunksRef.current, {
          type: "video/webm",
        });
        recordedChunksRef.current = [];
        downloadBlob(blob, `recording-${formatSaveStamp()}.webm`);

        // 2. 文字起こしテキストもまとめてローカルへ保存。録画中フラグを
        // 下ろす(=全員の音声認識を止める)のはstopRecording側で既に
        // 猶予期間を置いた後に行っているため、ここに来る時点では自分・
        // 他の参加者の最後の発言もできる限り届いている状態になっている
        // (2026-10報告対応: 交互に話すと文字起こしが追いつかない問題)。
        saveCaptionsLocally();
        setCaptionLines([]);

        cleanupRecordingResources();
        isStoppingRecordingRef.current = false;
        setIsStoppingRecording(false);
      };

      // ブラウザ標準の「共有を停止」ボタンが押された場合にも終了処理を
      // 行う(画面共有機能の既存実装と同じ考え方)。stopRecording()経由に
      // することで、ここも他の停止経路と同じく文字起こしの猶予期間を
      // 経てから保存されるようにする。
      displayStream.getVideoTracks()[0]?.addEventListener("ended", () => {
        stopRecording();
      });

      mediaRecorderRef.current = recorder;
      // タイムスライス指定無しだとondataavailableはstop()時にしか発火せず、
      // recordedChunksRef には停止するまで何も積まれない。録画中に誤って
      // 画面更新・タブを閉じてしまった場合でもその時点までの動画を保存
      // できるようにするため(2026-10追加)、5秒おきに区切ってこまめに
      // 確定させる(複数チャンクを1つのBlobにまとめても再生可能な1本の
      // webmになる、通常のMediaRecorderの使い方)。
      recorder.start(5000);

      // 2026-10報告(「冒頭数秒の発言が文字起こしされない」)対応: 文字
      // 起こしパイプラインの準備(マイクのタップ・AudioWorklet初期化等)
      // には多少の時間がかかる。録画中フラグ(recordingOn)をpresenceに
      // 立てる前にこの準備を済ませておくことで、「録画中」アイコンへの
      // 切り替え・会議室内の他参加者への通知(≒他参加者が話し始めてよい
      // タイミング)を、実際に文字起こしできる状態になるまで遅らせる。
      // forceStart=trueで呼ぶことで、まだrecordingOwnerIdが立っていない
      // (=このままだと「録画中ではない」と判定されて開始を見送ってしまう)
      // 状態でも、録画開始者本人からの明示的な呼び出しとして開始させる。
      setIsPreparingRecording(true);
      try {
        await startLocalSpeechPipeline(true);
      } finally {
        setIsPreparingRecording(false);
      }

      // 録画中フラグをpresence(players)に立てる。会議室の施錠と同じ
      // 仕組みのため、既に接続中の参加者にはpresence同期で即座に、
      // この後入室してくる参加者にも入室時のpresence同期で確実に伝わる
      // (2026-10報告: 以前はbroadcastのみだったため後から入った人には
      // 伝わらず、録画中でも録画ボタンを押せてしまっていた)。
      const self = selfState.current;
      if (self) {
        self.recordingOn = true;
        requestPresenceTrack();
        setPlayers((prev) => {
          const current = prev[self.id];
          if (!current) return prev;
          return { ...prev, [self.id]: { ...current, recordingOn: true } };
        });
      }
    } catch {
      // 共有ダイアログをキャンセルした場合などはここに来る。既存の画面
      // 共有開始処理と同じくエラー扱いにはしない。
    }
  }, [saveCaptionsLocally, cleanupRecordingResources, startLocalSpeechPipeline]);

  // 録画停止の猶予期間(2026-10追加)。交互に話したりすると、Web Speech
  // APIの文字起こしが追いつかず、停止操作の直後だと直前の発言が確定・
  // 配信される前に保存されてしまうという報告への対応。
  // 1段階目(RECORDING_STOP_GRACE_MS): まだ全員の音声認識・録画中フラグは
  //   そのままにしておき、会話が自然に途切れて各自の発言が確定される
  //   時間を与える。
  // 2段階目(RECORDING_STOP_FLUSH_MS): 録画中フラグを下ろして全員の音声
  //   認識にも終了を伝え(stopSpeechRecognition経由)、その停止信号と
  //   最後の確定結果がbroadcastで届くまでの時間を追加で待つ。
  // この後にようやく動画を確定し、字幕をまとめて保存する。
  // 2026-10報告対応: 文字起こしの音声をWorkerへ約10秒分まとめて送る方式
  // に変更したため(通話音声の途切れ対策)、その分の猶予も必要になり
  // 5秒→8秒に伸ばした(8秒+2秒=10秒。停止時に即座に未送信分を送る
  // ようにしているため、実際はWorker側の処理時間分の余裕があれば足りる
  // はずだが、安全に見ている)。
  const RECORDING_STOP_GRACE_MS = 8000;
  const RECORDING_STOP_FLUSH_MS = 2000;
  const stopRecording = useCallback(() => {
    if (isStoppingRecordingRef.current) return;
    isStoppingRecordingRef.current = true;
    setIsStoppingRecording(true);
    recordingStopStartAtRef.current = Date.now();
    setRecordingStopProgressPercent(0);
    // 10秒分まとめて送る方式(2026-10追加)のため、停止操作があった時点で
    // 即座に溜まっている分をWorkerへ送っておく(自然にたまるのを待つと
    // 最大10秒分の発言の確定が遅れ、下の猶予期間内に終わらない恐れが
    // あるため)。
    sherpaFlushPendingRef.current?.();

    window.setTimeout(() => {
      const self = selfState.current;
      if (self) {
        self.recordingOn = false;
        requestPresenceTrack();
        setPlayers((prev) => {
          const current = prev[self.id];
          if (!current) return prev;
          return { ...prev, [self.id]: { ...current, recordingOn: false } };
        });
      }

      window.setTimeout(() => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== "inactive") {
          // 動画の確定・字幕の保存・後片付けはrecorder.onstop内で行う。
          recorder.stop();
        } else {
          // 録画自体が既に止まっていた場合でも停止処理中フラグは戻す。
          isStoppingRecordingRef.current = false;
          setIsStoppingRecording(false);
        }
      }, RECORDING_STOP_FLUSH_MS);
    }, RECORDING_STOP_GRACE_MS);
  }, []);

  // 録画停止中(isStoppingRecording)の間、ヘッダーに出す進捗%表示を
  // 一定間隔で更新する(2026-10追加)。全体の猶予時間(GRACE+FLUSH)に対する
  // 経過時間の割合(0→100%)を表示するだけで、実際の保存完了タイミングとは
  // 厳密には一致しない(recorder.stop()後のonstop処理自体にもわずかに
  // 時間がかかるため)が、ユーザーへの目安としては十分。停止処理が終わったら
  // (falseに戻ったら)非表示に戻す。
  useEffect(() => {
    if (!isStoppingRecording) {
      setRecordingStopProgressPercent(null);
      recordingStopStartAtRef.current = null;
      return;
    }
    const totalMs = RECORDING_STOP_GRACE_MS + RECORDING_STOP_FLUSH_MS;
    const tick = () => {
      const startedAt = recordingStopStartAtRef.current;
      if (startedAt === null) return;
      const elapsed = Date.now() - startedAt;
      const progress = Math.min(100, Math.round((elapsed / totalMs) * 100));
      setRecordingStopProgressPercent(progress);
    };
    tick();
    const interval = window.setInterval(tick, 200);
    return () => window.clearInterval(interval);
  }, [isStoppingRecording]);

  // 2026-10報告: 録画停止〜実際の保存(動画・文字起こしテキストの
  // ダウンロード)までの猶予期間(最大7秒)は、会議室ゾーンから出ても
  // 処理自体は止まらない設計になっている(setTimeoutはReactの状態とは
  // 独立に動くため)。ただし、この間にブラウザのタブを閉じたりページを
  // リロードされてしまうと、その時点でJSの実行自体が止まるため、
  // いかなる実装でも保存を続けることはできない。唯一対策できるのは
  // ここで、この猶予期間中だけブラウザ標準の「このページを離れますか」
  // 確認を出し、誤ってタブを閉じてしまうのを防ぐことである。
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!isStoppingRecordingRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // 2026-10追加: (上の警告とは別に)録画中(停止処理中ではない通常の
  // 録画中)にページを更新・閉じられた場合でも、その時点までの動画・
  // 文字起こしをローカルへ保存する。MediaRecorderをタイムスライス付き
  // (5秒おき、start(5000)参照)で開始しているため、recordedChunksRef.
  // currentには直前5秒以内までの動画データが既に積まれている。stop()を
  // 呼んで正式な終了処理(onstop)の完了を待つ余裕は無い(ページが実際に
  // 閉じ始めると非同期処理は実行されない)ため、ここでは既に確定済みの
  // チャンク・字幕だけをそのまま保存する(直前5秒分・未デコード分は
  // 失われる可能性がある、ベストエフォート)。既に正規の停止保存フロー
  // (stopRecording→recorder.onstop)が進行中の場合はそちら側に任せ、
  // 二重保存にならないようにする。
  // 2026-10報告: 「文字起こしは保存されるのに動画が保存されない」との
  // 報告があった。ブラウザ(特にChrome系)は、beforeunload中に複数の
  // ダウンロードを連続して発生させると、後から発生させた方だけが確実に
  // 成功し、先に発生させた方は(ページの破棄が先に進んでしまい)サイレント
  // に失敗することがある。動画(Blob生成に時間がかかる、サイズも大きい)
  // を先に、文字起こし(小さく速い)を後にしていたため、動画側が破棄され
  // やすかったと考えられる。より重要な動画を後に(=確実に成功する側に)
  // 持ってくるよう順序を入れ替える。
  useEffect(() => {
    const handler = () => {
      if (recordingOwnerIdRef.current !== selfId.current) return;
      if (isStoppingRecordingRef.current) return;
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state === "inactive") return;
      saveCaptionsLocally(true);
      if (recordedChunksRef.current.length > 0) {
        const blob = new Blob(recordedChunksRef.current, {
          type: "video/webm",
        });
        downloadBlob(blob, `recording-${formatSaveStamp()}.webm`, true);
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saveCaptionsLocally]);

  const handleRecordButtonClick = useCallback(() => {
    if (recordingOwnerIdRef.current === selfId.current) {
      stopRecording();
      return;
    }
    if (recordingOwnerIdRef.current !== null) return;
    if (!recordingEnabled) return;
    setShowRecordConfirm(true);
  }, [stopRecording, recordingEnabled]);

  const confirmStartRecording = useCallback(() => {
    setShowRecordConfirm(false);
    startRecording();
  }, [startRecording]);

  const declineStartRecording = useCallback(() => {
    setShowRecordConfirm(false);
  }, []);

  // 録画中に会議エリアから出ようとした時の確認(2026-10追加)。「はい」を
  // 選ぶとstopRecording()でisStoppingRecordingRefが立ち、移動ブロックの
  // 条件から外れるため、次の移動入力からは普通に外へ出られるようになる
  // (アバターを強制移動させる必要は無い)。
  const confirmExitZoneWhileRecording = useCallback(() => {
    setShowExitZoneWhileRecordingConfirm(false);
    exitZonePromptShownRef.current = false;
    exitBlockDirectionRef.current = null;
    stopRecording();
  }, [stopRecording]);
  const declineExitZoneWhileRecording = useCallback(() => {
    setShowExitZoneWhileRecordingConfirm(false);
    // exitZonePromptShownRefはここでリセットしない。まだ壁(境界)に
    // 向けて移動入力が続いている可能性が高く、リセットすると次のフレーム
    // で即座にポップアップが再表示されてしまうため。壁から実際に離れた
    // (touchingに戻った)タイミングで自動的にリセットされる。
    // 2026-10追加: ポップアップ表示中は移動を全凍結しているため、表示中に
    // 横方向の入力を続けると壁に張り付いたまま横移動ができなくなる
    // (軸ごとのブロックのみだと発生する問題)。「いいえ」を選んだ瞬間に
    // だけ、境界に近づいた移動方向と反対へ10pxだけ押し戻すことで、壁から
    // 少し離れて横移動の余地を作る。
    const dir = exitBlockDirectionRef.current;
    exitBlockDirectionRef.current = null;
    if (dir) {
      const self = selfState.current;
      if (self) {
        self.x -= dir.dx * 10;
        self.y -= dir.dy * 10;
        setPlayers((prev) => {
          const existing = prev[self.id];
          if (!existing) return prev;
          return {
            ...prev,
            [self.id]: { ...existing, x: self.x, y: self.y },
          };
        });
      }
    }
  }, []);

  // 録画中に「退室」ボタンを押した時の確認(2026-10追加、録画開始者の
  // 場合のみ)。
  const handleLeaveRoomButtonClick = useCallback(() => {
    if (recordingOwnerIdRef.current === selfId.current) {
      setShowLeaveRoomWhileRecordingConfirm(true);
      return;
    }
    handleLeaveRoom();
  }, [handleLeaveRoom]);
  // ログアウトボタン押下時の処理(2026-11-21追加)。録画の開始者が会議室の
  // 中から押した場合は、「自分のルームへ」ボタンと同じくhandleLeaveRoomButtonClick
  // を呼ぶだけにする(既存の録画中確認ダイアログ・保存処理は一切変更しない)。
  // 行き先は常に"/login"(共用パソコンのログアウト画面に招待URLが残ると、
  // 次に使った別の人がその招待URLから入れてしまうため、招待URLには戻さない)。
  const handleLogoutButtonClick = useCallback(() => {
    if (recordingOwnerIdRef.current === selfId.current) {
      handleLeaveRoomButtonClick();
      return;
    }
    // 段階E-5-1b(2026-11-25)。共用パソコンで次に使う人に前の人の入力
    // 途中の名前が残らないよう、ログアウト時に一時保存を消す。
    const userId = authUserIdRef.current;
    if (userId) clearNameDraft(userId);
    setIsLoggingOut(true);
    performLogout().catch(() => setIsLoggingOut(false));
  }, [handleLeaveRoomButtonClick]);
  // 「マスター画面へ」押下時の処理(2026-11-22追加)。録画の開始者が会議室の
  // 中から押した場合は、「自分のルームへ」「ログアウト」と同じく
  // handleLeaveRoomButtonClickを呼ぶだけにする(既存の録画中確認ダイアログ・
  // 保存処理は一切変更しない)。
  const handleGoToMasterButtonClick = useCallback(() => {
    if (recordingOwnerIdRef.current === selfId.current) {
      handleLeaveRoomButtonClick();
      return;
    }
    window.location.assign("/master");
  }, [handleLeaveRoomButtonClick]);
  const confirmLeaveRoomWhileRecording = useCallback(() => {
    setShowLeaveRoomWhileRecordingConfirm(false);
    handleLeaveRoom();
  }, [handleLeaveRoom]);
  const declineLeaveRoomWhileRecording = useCallback(() => {
    setShowLeaveRoomWhileRecordingConfirm(false);
  }, []);

  // 音声通話の残り時間が尽きた際に、マイクを強制的にオフにする(画面共有・
  // ビデオ通話の強制終了と同じ考え方)。次にオンにしようとしてもtoggleMic側
  // のガードで弾かれる。
  const forceMuteMic = useCallback(async () => {
    const room = livekitRoomRef.current;
    if (room) {
      try {
        await room.localParticipant.setMicrophoneEnabled(false);
      } catch {
        // 既にオフになっている場合などは無視
      }
    }
    setMicEnabled(false);
    if (selfState.current) {
      selfState.current.micOn = false;
      requestPresenceTrack();
      const self = selfState.current;
      setPlayers((prev) => {
        const current = prev[self.id];
        if (!current) return prev;
        return { ...prev, [self.id]: { ...current, micOn: false } };
      });
    }
  }, []);

  // 退室時、プレビュー表示用のref参照をリセットする。実体(マイク・カメラ・
  // 画面共有のトラック停止)はLiveKit側のroom.disconnect()が担うため、
  // ここで直接track.stop()は呼ばない(LiveKit側のpublication状態と
  // 食い違うため)。
  useEffect(() => {
    if (!joined) return;
    return () => {
      screenStreamRef.current = null;
      cameraStreamRef.current = null;
    };
  }, [joined]);

  // 距離判定に使う値(x, y, meetingZoneId)だけを拾った軽量な文字列。
  // players全体を依存配列にすると、名前・ステータス・マイク状態など
  // 距離と無関係な変化(移動中は方向転換のたびにも発生する)でまで
  // 全員分の距離計算が再実行されてしまっていたため、実際に距離判定へ
  // 影響する値だけを比較対象にする。
  const positionSignature = useMemo(
    () =>
      Object.values(players)
        .map((p) => `${p.id}:${p.x}:${p.y}:${p.meetingZoneId ?? ""}`)
        .join("|"),
    [players],
  );

  // ---- 音声・映像・画面共有:LiveKit購読対象を計算 ----
  // 条件は「同じミーティングエリアに二人ともいる」か「一定距離より近い(近接ボイスチャット)」。
  // 距離判定には余裕(ヒステリシス)を持たせ、境界線上での購読ON/OFFの
  // チラつきを防いでいる。特に「前回すでに対象だった相手」は、少し動いた
  // だけで音声通話や画面共有が切れてしまわないよう、対象から外れる距離を
  // 大きく広げている(実際にその場を離れるまでは繋がったままにする)。
  // ミーティングエリア(通常のkind:"meeting"・会議室kind:"conference")は
  // 近接判定(緑サークル)から完全に隔離する。以前は「同じエリアにいれば
  // 無条件で対象」を距離判定のOR条件として足しているだけだったため、
  // 一方だけがエリア内にいる場合には距離判定の方が生きてしまい、エリアの
  // 境界付近で外の人の緑サークルに入ると音声・映像が漏れる不具合があった
  // (2026-09報告)。自分または相手のどちらかがこれらのエリアに関与する
  // 場合は、同じエリアかどうかだけで判定し、距離は一切見ない(=内外を
  // またぐ組み合わせは常に対象外)。"announcement"(全体アナウンス)は
  // 仕様上むしろ全員に届けたいエリアのため対象外のまま、"work"は音声・
  // 映像自体を強制OFFにしているため実質関係ない。
  const isIsolatedMeetingZone = useCallback(
    (zoneId: string | null | undefined) => {
      if (!zoneId) return false;
      const zone = meetingZonesRef.current.find((z) => z.id === zoneId);
      return !zone || (zone.kind !== "announcement" && zone.kind !== "work");
    },
    [],
  );
  // 「会議室」(kind: conference)限定の判定。通話・画面共有が繋がる範囲
  // (eligiblePeerIds)自体はミーティングエリア(meeting)・会議室
  // (conference)どちらもisIsolatedMeetingZoneで同じく隔離するが、画面
  // 共有の排他制御(同時に1人まで)・常時表示プレビュー行の「会議室
  // スタイル」表示(固定サイズタイル・カメラOFF時のプレースホルダー・
  // 施錠アイコン)・「会議画面」モーダルは会議室だけの機能で、
  // ミーティングエリアには持ち込まない(2026-09報告: 「近接判定と全く
  // 同じ挙動でよく、範囲がミーティングエリアの範囲に広がるだけ」との
  // 指定)。
  const isConferenceZone = useCallback(
    (zoneId: string | null | undefined) => {
      if (!zoneId) return false;
      const zone = meetingZonesRef.current.find((z) => z.id === zoneId);
      return zone?.kind === "conference";
    },
    [],
  );
  const eligiblePeerIds = useMemo(() => {
    const self = players[selfId.current];
    if (!self) return [] as string[];
    return Object.values(players)
      .filter((p) => {
        if (p.id === selfId.current) return false;
        if (
          isIsolatedMeetingZone(self.meetingZoneId) ||
          isIsolatedMeetingZone(p.meetingZoneId)
        ) {
          return (
            !!self.meetingZoneId &&
            !!p.meetingZoneId &&
            self.meetingZoneId === p.meetingZoneId
          );
        }
        const dist = Math.hypot(p.x - self.x, p.y - self.y);
        const wasEligible = eligiblePeerIdsRef.current.includes(p.id);
        const threshold = wasEligible
          ? PROXIMITY_RADIUS + 20
          : PROXIMITY_RADIUS;
        return dist <= threshold;
      })
      .map((p) => p.id)
      .sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionSignature]);
  const eligibleKey = eligiblePeerIds.join(",");

  useEffect(() => {
    eligiblePeerIdsRef.current = eligiblePeerIds;
  }, [eligiblePeerIds]);

  // ---- 全体アナウンスエリア・全体アナウンス機能:音声だけの購読対象を追加で計算 ----
  // 全体アナウンスエリア(kind: "announcement")内でマイクONの相手、または
  // ヘッダーの全体アナウンス機能(announcementOn。2026-09追加、物理的な
  // エリアにいるのと同じ扱い)がONかつマイクONの相手は、距離・エリアに
  // 関わらずルーム内全員が音声だけ強制購読する(映像は対象外、通常の
  // 近接判定のまま)。カメラ用のeligiblePeerIdsとは別に音声専用の
  // リストを持つのはこのため。
  const audioEligiblePeerIds = useMemo(() => {
    // 2026-11-29:運営者の依頼で、会議室・ミーティングエリアの中にいる人には
    // 全体アナウンスを届けない(会議の邪魔になるため)。アナウンスする人が
    // 会議室の中にいる時、同じ会議室の人には eligiblePeerIds で今までどおり
    // 聞こえ、外の人にはアナウンスとして届く。
    const self = players[selfId.current];
    if (self && isIsolatedMeetingZone(self.meetingZoneId)) {
      return eligiblePeerIds;
    }
    const announcementZoneIds = new Set(
      meetingZones
        .filter((z) => z.kind === "announcement")
        .map((z) => z.id),
    );
    const announcers = Object.values(players)
      .filter(
        (p) =>
          p.id !== selfId.current &&
          !!p.micOn &&
          ((!!p.meetingZoneId && announcementZoneIds.has(p.meetingZoneId)) ||
            !!p.announcementOn),
      )
      .map((p) => p.id);
    if (announcers.length === 0) return eligiblePeerIds;
    return Array.from(new Set([...eligiblePeerIds, ...announcers])).sort();
  }, [eligiblePeerIds, meetingZones, players, isIsolatedMeetingZone]);
  const audioEligibleKey = audioEligiblePeerIds.join(",");
  const audioEligiblePeerIdsRef = useRef<string[]>([]);
  useEffect(() => {
    audioEligiblePeerIdsRef.current = audioEligiblePeerIds;
  }, [audioEligiblePeerIds]);

  // ---- LiveKit(音声・カメラ・画面共有):近接方式に合わせて購読を切り替える ----
  // 「会議画面」機能(2026-09追加)もこの近接判定(eligiblePeerIds、同じ
  // 会議室にいるか・近くにいるか)をそのまま使う。会議室の外の人には
  // 一切影響しない。
  // 接続そのものはLiveKitのRoom(SFU)へ1本だけなので、ここでは相手ごとの
  // トラック購読(setSubscribed)をオン/オフするだけで済む
  // (以前のPeerConnectionメッシュのような接続の作成/破棄は不要)。
  // applyProximitySubscriptionsRefに常に最新版を入れておき、依存配列の
  // 変化を待たずにピンポイントで呼び直せるようにしている(スマホの画面
  // オフ→復帰でLiveKit SDKが裏で再接続している最中にこのeffectが走ると、
  // setSubscribed(true)が再接続処理と競合して反映されないことがあり、
  // 「画面を戻しても相手の声が聞こえず、少し動く(=別の理由でこのeffectが
  // 再実行される)と聞こえる」不具合の原因になっていた。RoomEvent.Reconnected
  // 発火時とタブ/画面復帰時に明示的に呼び直すことで解消する)。
  const applyProximitySubscriptionsRef = useRef<() => void>(() => {});
  useEffect(() => {
    const apply = () => {
      if (!joined) return;
      const room = livekitRoomRef.current;
      if (!room) return;
      const audioEligibleSet = new Set(audioEligiblePeerIds);
      const eligibleSet = new Set(eligiblePeerIds);
      room.remoteParticipants.forEach((participant) => {
        const shouldSubscribeAudio =
          !receptionSuspended && audioEligibleSet.has(participant.identity);
        const shouldSubscribeCamera =
          !receptionSuspended && eligibleSet.has(participant.identity);
        participant.audioTrackPublications.forEach((pub) => {
          if (pub.isSubscribed !== shouldSubscribeAudio) {
            pub.setSubscribed(shouldSubscribeAudio);
          }
        });
        participant.videoTrackPublications.forEach((pub) => {
          // ScreenShareはここでは対象外とし、「自動視聴」effectが個別に
          // 制御する。
          if (pub.source !== Track.Source.Camera) return;
          if (pub.isSubscribed !== shouldSubscribeCamera) {
            pub.setSubscribed(shouldSubscribeCamera);
          }
        });
      });
    };
    applyProximitySubscriptionsRef.current = apply;
    apply();
    // livekitConnectedもdepsに含める。購読対象(eligibleKey/audioEligibleKey)
    // はSupabase presence/meetingZonesの取得から決まり、LiveKitの接続完了とは
    // 非同期に(どちらが先とも限らないタイミングで)確定する。もし購読対象が
    // 既に確定した"後"でLiveKitが接続完了した場合、depsに変化がないため
    // このeffectは再実行されず、接続直後に一度も購読が反映されないままに
    // なることがあった(G-2: 全体アナウンスエリアで先に発信していた相手の
    // 音声・画面共有が、後から入室した人にだけ届かない不具合の原因)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligibleKey, audioEligibleKey, joined, livekitConnected, receptionSuspended]);

  // 画面共有の視聴対象を自動追従させる。会議室(kind: conference)内に
  // いる間は、「会議画面」機能に伴う排他制御(startScreenShare/
  // screen-share-claim参照。会議室のみの機能)により同じ会議室内の
  // 画面共有は常に0〜1人になるため、手動選択(クリック)ではなくpresence
  // 上でsharingScreen=trueの相手へ自動的に追従させる。
  // 会議室の外(ミーティングエリア内を含む。複数人が同時に共有できる
  // 通常の近接判定のまま)は以前と同じ手動選択のまま(サムネイルクリックで
  // 設定)なので、ここでは選んだ相手が共有をやめた・近接範囲外に出た
  // 場合の解除だけを行う(即座に解除すると、presenceの瞬間的な揺らぎで
  // 誤って解除してしまうことがあるため、5秒待っても状況が変わらなければ
  // 解除する。会議室内は排他制御自体がpresenceに即反映されるため、この
  // 猶予は不要)。
  useEffect(() => {
    const inConferenceRoom = isConferenceZone(
      selfState.current?.meetingZoneId,
    );
    if (inConferenceRoom) {
      const eligibleSet = new Set(eligiblePeerIds);
      const sharer = Object.values(players).find(
        (p) =>
          p.id !== selfId.current && p.sharingScreen && eligibleSet.has(p.id),
      );
      setSelectedScreenSharerId(sharer ? sharer.id : null);
      return;
    }
    if (!selectedScreenSharerId) return;
    const eligibleSet = new Set(eligiblePeerIds);
    const stillSharingNearby =
      eligibleSet.has(selectedScreenSharerId) &&
      players[selectedScreenSharerId]?.sharingScreen;
    if (stillSharingNearby) return;
    const timer = setTimeout(() => {
      setSelectedScreenSharerId(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [players, eligiblePeerIds]);

  // ---- 誰かの画面共有を視聴中かどうかをpresenceに反映する ----
  // マスター画面の「画面共有視聴中」人数集計のために使う。実際に映像を
  // 受信できているか(remoteScreenStreamsに実体があるか)まで見て判定する。
  const isWatchingScreenRef = useRef(false);
  useEffect(() => {
    if (!joined) return;
    const eligibleSet = new Set(eligiblePeerIds);
    const isWatching = Object.values(players).some(
      (p) =>
        p.id !== selfId.current &&
        p.sharingScreen &&
        eligibleSet.has(p.id) &&
        !!remoteScreenStreams[p.id],
    );
    isWatchingScreenRef.current = isWatching;
    if (selfState.current && selfState.current.watchingScreen !== isWatching) {
      selfState.current.watchingScreen = isWatching;
      requestPresenceTrack();
    }
  }, [players, eligiblePeerIds, remoteScreenStreams, joined]);

  // ---- 画面共有の視聴累積時間をDBへ記録する(マスター画面の集計用) ----
  // 30秒おきに、その時点で視聴中であれば30秒分を加算する(視聴者ごとに
  // クライアントがそれぞれ加算するため、5人が同時に見ていれば5人分×時間が
  // 積み上がる)。短時間の視聴の端数(30秒未満)は切り捨てられる。
  useEffect(() => {
    if (!joined) return;
    const interval = setInterval(() => {
      if (!isWatchingScreenRef.current) return;
      supabase.rpc("increment_screen_watch_seconds", { seconds: 30 }).then(
        ({ error }) => {
          if (error) {
            // eslint-disable-next-line no-console
            console.error("画面共有視聴累積時間の記録に失敗しました", error);
          }
        },
      );
    }, 30000);
    return () => clearInterval(interval);
  }, [joined, supabase]);

  // ---- 画面共有の「1日あたり利用時間」上限管理 ----
  // プランが無制限(null)の場合は、そもそも上限管理自体が不要なので
  // DBへの読み書きを一切行わない(remainingSecondsはnullのまま=無制限扱い)。
  // 有限の場合、入室時に本日ここまでの使用済み秒数を取得し、プラン上限
  // との差分を残り時間として保持する(4:00リセット・日付キーの算出は
  // DB側で行う)。
  const screenShareDailyLimitSeconds =
    screenShareDailyMinutes === null ? null : screenShareDailyMinutes * 60;
  useEffect(() => {
    if (!joined || screenShareDailyLimitSeconds === null) return;
    let cancelled = false;
    supabase
      .rpc("get_daily_usage_used_seconds", { p_kind: "screen_share" })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("画面共有利用時間の取得に失敗しました", error);
          return;
        }
        setScreenShareRemainingSeconds(
          Math.max(0, screenShareDailyLimitSeconds - (data ?? 0)),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [joined, supabase, screenShareDailyLimitSeconds]);

  // 前回の記録時刻からの実経過時間を計算してサーバーへ加算する
  // (voiceCallの同種の修正と同じ理由。以前は「共有中、30秒おきに固定で
  // 30秒加算」だったため、共有終了の瞬間から次のハートビートまでの端数が
  // 失われ、再開すると使用時間がまき戻って見えていた。2026-09報告)。
  const screenShareLastFlushAtRef = useRef<number | null>(null);
  const flushScreenShareUsage = useCallback(() => {
    const lastAt = screenShareLastFlushAtRef.current;
    if (lastAt === null || screenShareDailyLimitSeconds === null) return;
    const now = Date.now();
    screenShareLastFlushAtRef.current = now;
    const elapsedSeconds = Math.round((now - lastAt) / 1000);
    if (elapsedSeconds <= 0) return;
    supabase
      .rpc("increment_daily_usage_seconds", {
        p_kind: "screen_share",
        seconds: elapsedSeconds,
      })
      .then(({ data, error }) => {
        if (error) {
          // eslint-disable-next-line no-console
          console.error("画面共有利用時間の記録に失敗しました", error);
          return;
        }
        const remaining = Math.max(
          0,
          screenShareDailyLimitSeconds - (data ?? 0),
        );
        setScreenShareRemainingSeconds(remaining);
        if (remaining <= 0) {
          setShareError(t("screenShare.dailyLimitReachedAutoStop"));
          stopScreenShare();
        }
      });
  }, [supabase, screenShareDailyLimitSeconds, stopScreenShare]);

  useEffect(() => {
    if (!joined || screenShareDailyLimitSeconds === null || !screenSharing) {
      return;
    }
    screenShareLastFlushAtRef.current = Date.now();
    const interval = setInterval(flushScreenShareUsage, 30000);
    return () => {
      clearInterval(interval);
      flushScreenShareUsage();
      screenShareLastFlushAtRef.current = null;
    };
  }, [
    joined,
    screenSharing,
    screenShareDailyLimitSeconds,
    flushScreenShareUsage,
  ]);

  // 共有中は表示用に1秒おきでローカルカウントダウンする(サーバー同期は
  // 上の30秒ハートビートに任せ、ここは見た目の滑らかさのためだけの近似値)。
  useEffect(() => {
    if (!screenSharing || screenShareDailyLimitSeconds === null) return;
    const interval = setInterval(() => {
      setScreenShareRemainingSeconds((prev) =>
        prev === null ? prev : Math.max(0, prev - 1),
      );
    }, 1000);
    return () => clearInterval(interval);
  }, [screenSharing, screenShareDailyLimitSeconds]);

  // ---- ビデオ通話の「1日あたり利用時間」上限管理(画面共有と同じ仕組み) ----
  const videoCallDailyLimitSeconds =
    videoCallDailyMinutes === null ? null : videoCallDailyMinutes * 60;
  useEffect(() => {
    if (!joined || videoCallDailyLimitSeconds === null) return;
    let cancelled = false;
    supabase
      .rpc("get_daily_usage_used_seconds", { p_kind: "video_call" })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("ビデオ通話利用時間の取得に失敗しました", error);
          return;
        }
        setVideoCallRemainingSeconds(
          Math.max(0, videoCallDailyLimitSeconds - (data ?? 0)),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [joined, supabase, videoCallDailyLimitSeconds]);

  // 理由はscreenShare/voiceCallの同種の修正と同じ(2026-09報告)。
  const videoCallLastFlushAtRef = useRef<number | null>(null);
  const flushVideoCallUsage = useCallback(() => {
    const lastAt = videoCallLastFlushAtRef.current;
    if (lastAt === null || videoCallDailyLimitSeconds === null) return;
    const now = Date.now();
    videoCallLastFlushAtRef.current = now;
    const elapsedSeconds = Math.round((now - lastAt) / 1000);
    if (elapsedSeconds <= 0) return;
    supabase
      .rpc("increment_daily_usage_seconds", {
        p_kind: "video_call",
        seconds: elapsedSeconds,
      })
      .then(({ data, error }) => {
        if (error) {
          // eslint-disable-next-line no-console
          console.error("ビデオ通話利用時間の記録に失敗しました", error);
          return;
        }
        const remaining = Math.max(
          0,
          videoCallDailyLimitSeconds - (data ?? 0),
        );
        setVideoCallRemainingSeconds(remaining);
        if (remaining <= 0) {
          setCallError(t("videoCall.dailyLimitReachedAutoStop"));
          stopVideoCall();
        }
      });
  }, [supabase, videoCallDailyLimitSeconds, stopVideoCall]);

  useEffect(() => {
    if (!joined || videoCallDailyLimitSeconds === null || !inCall) return;
    videoCallLastFlushAtRef.current = Date.now();
    const interval = setInterval(flushVideoCallUsage, 30000);
    return () => {
      clearInterval(interval);
      flushVideoCallUsage();
      videoCallLastFlushAtRef.current = null;
    };
  }, [joined, inCall, videoCallDailyLimitSeconds, flushVideoCallUsage]);

  useEffect(() => {
    if (!inCall || videoCallDailyLimitSeconds === null) return;
    const interval = setInterval(() => {
      setVideoCallRemainingSeconds((prev) =>
        prev === null ? prev : Math.max(0, prev - 1),
      );
    }, 1000);
    return () => clearInterval(interval);
  }, [inCall, videoCallDailyLimitSeconds]);

  // ---- 音声通話の「1日あたり利用時間」上限管理(画面共有・ビデオ通話と同じ仕組み) ----
  // 「音声通話中」は、マイクがONかつ近くに人がいる(eligiblePeerIds.length > 0、
  // 実際に音声を送信し得る)状態として計測する(マスター画面の「音声通話中」
  // バッジと同じeligiblePeerIds基準に、送信中かどうかの条件を足したもの)。
  const voiceCallDailyLimitSeconds =
    voiceCallDailyMinutes === null ? null : voiceCallDailyMinutes * 60;
  useEffect(() => {
    if (!joined || voiceCallDailyLimitSeconds === null) return;
    let cancelled = false;
    supabase
      .rpc("get_daily_usage_used_seconds", { p_kind: "voice_call" })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("音声通話利用時間の取得に失敗しました", error);
          return;
        }
        setVoiceCallRemainingSeconds(
          Math.max(0, voiceCallDailyLimitSeconds - (data ?? 0)),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [joined, supabase, voiceCallDailyLimitSeconds]);

  const isVoiceCallActive = micEnabled && eligiblePeerIds.length > 0;

  // ①③: タブ非アクティブ/バックグラウンド化時に在席ステータスを自動で
  // 切り替えるための共通ヘルパー(設定画面を経由せず、一時的な在席状態
  // だけを変える。saveSettingsと同じ「ref更新→setPlayers→channel.track」
  // のパターン)。
  const applyAutoPresenceStatus = useCallback((status: PresenceStatus) => {
    if (!selfState.current || selfState.current.status === status) return;
    selfState.current.status = status;
    const updated = selfState.current;
    setPlayers((prev) => ({ ...prev, [updated.id]: { ...updated } }));
    requestPresenceTrack();
  }, []);

  // タブ非表示からの復帰時など、「離席中」等の一時的な自動ステータスを
  // 解除する際に本来戻すべき値。会議室(kind: "conference")に今も
  // 物理的にいる間は「取込み中」を維持し、いなければ自分が設定している
  // ステータスへ戻す。
  const getContextualStatus = useCallback((): PresenceStatus => {
    return insideConferenceZoneIdsRef.current.size > 0
      ? "busy"
      : manualStatusRef.current;
  }, []);

  // ---- タブ非アクティブ・アプリのバックグラウンド化への対応 ----
  // 永遠ログイン状態(PC)・永遠入室状態を防ぐため。
  // PC(①): マイク・ビデオ通話・画面共有のいずれかがON中は、タブを
  //   切り替えてもステータス変更やカウントダウンは一切行わない
  //   (isActiveCallでガード。既存のisVoiceCallActiveのような周囲判定
  //   ではなく、トグルの生の状態で見る)。いずれもOFFの状態でタブを
  //   非アクティブにしても即座には離席中にせず、DESKTOP_AUTO_AWAY_SECONDS
  //   (10分)経過した時点で初めてステータスを「離席中」にする(2026-09
  //   報告:一瞬タブを切り替えただけで離席中表示になるのを避けるため)。
  //   さらにDESKTOP_AUTO_LOGOUT_SECONDS(8時間、非表示になった時点から
  //   起算)経過でルームから強制退出させる(handleLeaveRoomと同じ、
  //   アカウントのログアウトはしない後始末)。タブに戻ると、会議室に
  //   まだいれば「取込み中」、いなければ自分が設定しているステータスへ
  //   即座に戻す(getContextualStatus参照)。
  // スマホ(③): PCと異なり、マイク・ビデオがONでも容赦なく画面オフ/
  //   バックグラウンド化した瞬間に強制マイクオフ・ビデオオフにし、
  //   即座にステータスを「離席中」にする(2026-09報告: スマホは画面を
  //   伏せても通話中判定のまま何もしない旧仕様だと、気づかず延々と
  //   マイクが繋がりっぱなしになってしまうため。PCと異なり遅延を
  //   挟まない)。MOBILE_AUTO_LOGOUT_SECONDS(10分)その状態が続いたら
  //   ルームから退室させる(ログアウトはしない・ロビーに戻すだけ。
  //   従来の「アカウントごとログアウト」仕様は廃止した)。タブに戻れば
  //   在席状態のみ復帰させる(マイク・ビデオはOFFのままとし、自動では
  //   再開しない)。
  // 自動で「離席中」にした場合のみ、復帰時に元のステータスへ戻す
  // (autoAwayRef/awayAppliedRefで判定。ユーザーが手動で「取込み中」等を
  // 選んでいた場合にタブ復帰で勝手に上書きしてしまわないようにするため)。
  // hiddenSinceRefは実際に非表示になった時刻(壁時計)を覚えておき、復帰時に
  // 実経過時間を計算するために使う(2026-09報告: スマホは画面オフ中に
  // OSがタブ自体をサスペンドし、setTimeoutが時間通り発火しない/全く発火
  // しないことがある。その状態で画面をオンに戻すと「退室していないまま」
  // 扱いになり、LiveKitが自動再接続して相手にアバターが再表示される不具合
  // があったため、復帰のたびに実時間で猶予を超えていないか検算し、超えて
  // いれば復帰時点で確実に退室させる)。joined中は同じセッションとして
  // 値を保持したいので(タブ非表示のままisActiveCallが変化してeffectが
  // 再実行されても猶予のカウントダウンをリセットしないため)、effect内
  // ローカル変数ではなくuseRefにしている。
  const isActiveCall = micEnabled || inCall || screenSharing;
  const autoAwayRef = useRef(false);
  const hiddenSinceRef = useRef<number | null>(null);
  // PC限定:今回の非表示セッションで、実際に「離席中」を適用済みかどうか
  // (DESKTOP_AUTO_AWAY_SECONDSの猶予中はfalseのまま)。
  const awayAppliedRef = useRef(false);
  useEffect(() => {
    if (!joined) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    // スマホ/PCの判定は、既存のカメラズーム判定(rAFループ)と同じ
    // 画面幅の基準(640px未満)に揃えている。
    const isMobileNow = () =>
      viewportRef.current.width > 0 && viewportRef.current.width < 640;

    const doLeave = () => {
      clearTimer();
      autoAwayRef.current = false;
      hiddenSinceRef.current = null;
      awayAppliedRef.current = false;
      setReceptionSuspended(false);
      handleLeaveRoom();
    };

    // PC専用:離席中への切り替え(10分後)・強制退出(8時間後)の2つの
    // タイマーを、hiddenSinceRefからの経過時間を基準に張り直す。
    // enterHiddenの再入(blur/visibilitychangeの重複発火)でも呼ばれる
    // ため、毎回経過時間を計算し直すことで猶予が延びたりリセットされたり
    // しないようにする。
    const scheduleDesktopTimers = () => {
      const now = Date.now();
      const hiddenSince = hiddenSinceRef.current ?? now;
      const elapsed = now - hiddenSince;
      const awayThresholdMs = DESKTOP_AUTO_AWAY_SECONDS * 1000;
      const leaveThresholdMs = DESKTOP_AUTO_LOGOUT_SECONDS * 1000;

      if (!awayAppliedRef.current && elapsed < awayThresholdMs) {
        timer = setTimeout(() => {
          awayAppliedRef.current = true;
          applyAutoPresenceStatus("away");
          scheduleDesktopTimers();
        }, awayThresholdMs - elapsed);
        return;
      }
      if (!awayAppliedRef.current) {
        awayAppliedRef.current = true;
        applyAutoPresenceStatus("away");
      }
      const leaveRemainingMs = Math.max(0, leaveThresholdMs - elapsed);
      timer = setTimeout(doLeave, leaveRemainingMs);
    };

    const enterHidden = () => {
      clearTimer();
      const mobile = isMobileNow();
      if (!mobile && isActiveCall) return;
      const now = Date.now();
      if (!autoAwayRef.current) {
        autoAwayRef.current = true;
        hiddenSinceRef.current = now;
        // スマホは即座に離席中にする(下のmobile分岐)。PCは
        // scheduleDesktopTimers側で猶予後に切り替えるため、ここでは
        // まだ適用しない。
        if (mobile) {
          applyAutoPresenceStatus("away");
        }
      }
      if (mobile) {
        // 2026-09報告: マイクを初めてONにする際、getUserMediaの許可
        // ダイアログが表示されている間、その端末側で(許可ダイアログに
        // フォーカスが移ることで)windowのblurイベントが発火し、この
        // enterHiddenが呼ばれてしまうことがあった。許可待ちのtoggleMicが
        // まだ進行中(micToggleInFlightRef)のところへ、ここのforceMuteMic()
        // が割り込むと、LiveKit SDK側は「同じソースの発行待ちがある」
        // ためそれを待ってから直後にmute()してしまい、結果的に「許可した
        // のにマイクがオンにならず、もう一度ボタンを押す必要がある」不具合
        // になっていた。進行中のトグルがある間は、ここでの強制OFFを
        // 見送る(本当にバックグラウンドへ行った場合は、この後の
        // visibilitychange等で改めてenterHiddenが呼ばれ、その時点では
        // トグルは完了しているため取りこぼさない)。
        if (!micToggleInFlightRef.current) {
          forceMuteMic();
        }
        if (!videoToggleInFlightRef.current) {
          stopVideoCall();
        }
        // 送信(マイク・カメラ)だけでなく受信側の購読も止める。止めない
        // と、画面がオフでも近くにいる相手のマイク音声がスピーカーから
        // 鳴り続けてしまう(2026-09報告)。
        setReceptionSuspended(true);
        const thresholdMs = MOBILE_AUTO_LOGOUT_SECONDS * 1000;
        const elapsed = now - (hiddenSinceRef.current ?? now);
        const remainingMs = Math.max(0, thresholdMs - elapsed);
        timer = setTimeout(doLeave, remainingMs);
      } else {
        scheduleDesktopTimers();
      }
    };

    const enterVisible = () => {
      clearTimer();
      if (!autoAwayRef.current) return;
      const hiddenSince = hiddenSinceRef.current;
      const thresholdMs =
        (isMobileNow()
          ? MOBILE_AUTO_LOGOUT_SECONDS
          : DESKTOP_AUTO_LOGOUT_SECONDS) * 1000;
      if (hiddenSince !== null && Date.now() - hiddenSince >= thresholdMs) {
        doLeave();
        return;
      }
      autoAwayRef.current = false;
      hiddenSinceRef.current = null;
      awayAppliedRef.current = false;
      setReceptionSuspended(false);
      // 会議室にまだいれば「取込み中」、いなければ自分が設定している
      // ステータスへ戻す。離席中を一度も適用していなかった場合(PCの
      // 10分未満での復帰)はステータスが変化していないため、この呼び出し
      // はapplyAutoPresenceStatus内の早期returnにより実質的に何もしない。
      applyAutoPresenceStatus(getContextualStatus());
      // receptionSuspendedの変化に反応する購読effectはこの直後に走るが、
      // ちょうどLiveKit SDKが裏で再接続中だと反映されないことがあるため
      // (RoomEvent.Reconnectedハンドラ参照)、少し待ってからもう一度
      // 明示的に呼び直す保険をかけておく。
      window.setTimeout(() => applyProximitySubscriptionsRef.current(), 1500);
    };

    // ①ウインドウの最小化はvisibilitychangeで捕捉できるはずだが、環境に
    // よっては発火が遅れる/されないことがある(2026-09報告: タブ切替では
    // 離席中になるのに最小化では反応しないケース)。document.hasFocus()
    // (ウインドウの最小化・非フォーカス状態でfalseになる、フォーカス系の
    // 独立したAPI)も合わせて判定することで、タブ切替と最小化を確実に
    // 同じ扱いにする。
    const isEffectivelyHidden = () =>
      document.visibilityState === "hidden" || !document.hasFocus();

    const reconcile = () => {
      if (isEffectivelyHidden()) {
        enterHidden();
      } else {
        enterVisible();
      }
    };

    // ②PCのスリープ/休止からの復帰検知。visibilitychangeだけでは通話中
    // (isActiveCall)の場合にタブ切替と区別できず何もしない仕様のため、
    // スリープしたまま延々と接続が繋がりっぱなしになってしまう。
    // setIntervalは通常のタブ切替や多少のGC停止ではほぼ狂わないが、
    // OSがスリープするとその間タイマー自体が止まるため、次に動き出した
    // 瞬間の実際の経過時間は本来の間隔を大きく超える。この差分(ドリフト)
    // でスリープを検知し、通話中かどうかに関わらず即座にマイク・ビデオ・
    // 画面共有を止めてルームから退出させる(ログアウトはしない)。
    // シャットダウンで実際にプロセスごと終了した場合はこの検知を待たず
    // 下のpagehideで対応する。スマホは画面オフ時の専用処理(enterHidden)
    // で同様のことを行うため対象外とする。
    const HEARTBEAT_MS = 15000;
    const SLEEP_DRIFT_MS = 30000;
    let lastTick = Date.now();
    const heartbeat = setInterval(() => {
      const now = Date.now();
      const gap = now - lastTick;
      lastTick = now;
      if (isMobileNow() || gap <= HEARTBEAT_MS + SLEEP_DRIFT_MS) return;
      forceMuteMic();
      stopVideoCall();
      stopScreenShare();
      doLeave();
    }, HEARTBEAT_MS);

    // ブラウザ/タブを実際に閉じた場合・PCをシャットダウンした場合は、上の
    // タイマーやスリープ検知を待たず即座にルームから退室させる
    // (ログアウトはしない)。pagehideはナビゲーションでも発火するため
    // 誤検知はあるが、副作用はhandleLeaveRoomと同じ「退室」に留まるため
    // 許容する。非同期処理を伴わない同期的な後始末のみのため、ページ破棄
    // 前でも確実に実行できる。
    const onPageHide = () => {
      doLeave();
    };

    if (isEffectivelyHidden()) {
      enterHidden();
    } else {
      // タブが表示・フォーカスされた状態での(再)マウント=新しいjoin
      // セッションの開始とみなし、前回の在席ブックキーピングを持ち越さ
      // ない(万一外部要因(管理者によるkick等)でリセットされないまま
      // 残っていた場合の保険)。
      autoAwayRef.current = false;
      hiddenSinceRef.current = null;
      awayAppliedRef.current = false;
    }
    document.addEventListener("visibilitychange", reconcile);
    window.addEventListener("blur", reconcile);
    window.addEventListener("focus", reconcile);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearTimer();
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", reconcile);
      window.removeEventListener("blur", reconcile);
      window.removeEventListener("focus", reconcile);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [
    joined,
    isActiveCall,
    handleLeaveRoom,
    forceMuteMic,
    stopVideoCall,
    stopScreenShare,
    applyAutoPresenceStatus,
    getContextualStatus,
  ]);

  // 前回の記録時刻からの実経過時間を計算してサーバーへ加算する。以前は
  // 「アクティブな間、30秒おきに固定で30秒加算」という作りだったため、
  // (1) マイクOFF・相手が離れる・退出などで通話が終わった瞬間から次の
  //     30秒ハートビートまでの端数(最大30秒弱)が記録されないまま失われ、
  //     再入室すると使用時間がまき戻って見える、
  // (2) スマホでタブがバックグラウンド化するとsetIntervalの発火が遅延・
  //     間引かれることがあり、実際の経過時間とズレる
  // という2つの問題があった(2026-09報告)。実時刻の差分から加算秒数を
  // 求める方式にすることで両方解消する。
  const voiceCallLastFlushAtRef = useRef<number | null>(null);
  const flushVoiceCallUsage = useCallback(() => {
    const lastAt = voiceCallLastFlushAtRef.current;
    if (lastAt === null || voiceCallDailyLimitSeconds === null) return;
    const now = Date.now();
    voiceCallLastFlushAtRef.current = now;
    const elapsedSeconds = Math.round((now - lastAt) / 1000);
    if (elapsedSeconds <= 0) return;
    supabase
      .rpc("increment_daily_usage_seconds", {
        p_kind: "voice_call",
        seconds: elapsedSeconds,
      })
      .then(({ data, error }) => {
        if (error) {
          // eslint-disable-next-line no-console
          console.error("音声通話利用時間の記録に失敗しました", error);
          return;
        }
        const remaining = Math.max(
          0,
          voiceCallDailyLimitSeconds - (data ?? 0),
        );
        setVoiceCallRemainingSeconds(remaining);
        if (remaining <= 0) {
          setMicError(t("mic.dailyLimitReachedAutoOff"));
          forceMuteMic();
        }
      });
  }, [supabase, voiceCallDailyLimitSeconds, forceMuteMic]);

  useEffect(() => {
    if (!joined || voiceCallDailyLimitSeconds === null || !isVoiceCallActive) {
      return;
    }
    voiceCallLastFlushAtRef.current = Date.now();
    const interval = setInterval(flushVoiceCallUsage, 30000);
    return () => {
      clearInterval(interval);
      // マイクOFF・相手が離れる・退出など、アクティブでなくなる瞬間に
      // 前回のハートビートからの端数分も必ずここで記録する。
      flushVoiceCallUsage();
      voiceCallLastFlushAtRef.current = null;
    };
  }, [joined, isVoiceCallActive, voiceCallDailyLimitSeconds, flushVoiceCallUsage]);

  useEffect(() => {
    if (!isVoiceCallActive || voiceCallDailyLimitSeconds === null) return;
    const interval = setInterval(() => {
      setVoiceCallRemainingSeconds((prev) =>
        prev === null ? prev : Math.max(0, prev - 1),
      );
    }, 1000);
    return () => clearInterval(interval);
  }, [isVoiceCallActive, voiceCallDailyLimitSeconds]);

  // 退室時、位置補間用の記録とAvatar DOM参照をクリアする。音声・映像・
  // 画面共有はLiveKit側のroom.disconnect()が担当するが、念のため
  // remoteStreams/remoteCallStreams/remoteScreenStreamsもここで
  // 確実にリセットしておく。
  useEffect(() => {
    if (!joined) return;
    return () => {
      peerPositionsRef.current.clear();
      avatarRefs.current.clear();
      setRemoteStreams({});
      setRemoteScreenStreams({});
      setRemoteCallStreams({});
    };
  }, [joined]);

  // 相手から離れて映像が届かなくなったら、開いていた全画面表示も自動的に閉じる。
  // 画面共有は選択(クリック)と同時に購読を開始するため、開いた直後は
  // まだストリームが届いていない一瞬が必ずある。一度もストリームが
  // 届いていないうちに「届いていない」を理由に閉じてしまわないよう、
  // 一度でも届いたことがある場合だけ「消えた」を検知して閉じる。
  const expandedMediaHadStreamRef = useRef(false);
  useEffect(() => {
    if (!expandedMedia) {
      expandedMediaHadStreamRef.current = false;
      return;
    }
    const streamMap =
      expandedMedia.kind === "screen" ? remoteScreenStreams : remoteCallStreams;
    if (streamMap[expandedMedia.peerId]) {
      expandedMediaHadStreamRef.current = true;
      return;
    }
    if (!expandedMediaHadStreamRef.current) return;
    // 2026-09報告: スマホで画面共有を最大化表示すると、そのtrackSidを
    // 初めて購読した時だけ一瞬で解除されてしまう不具合があった。原因は
    // 上のTrackSubscribedハンドラにあるD-1(黒画面固まり)対策のキーフレーム
    // 再要求(購読を一度false→true に切り替える、最大約1.8秒のkick処理)で、
    // その間remoteScreenStreamsから一瞬だけストリームが消えることを、この
    // effectが「相手が共有をやめた」と誤検知して即座に閉じていたため
    // (kickはtrackSidごとに1回しか走らないため、2回目以降の視聴では
    // 再現しない)。selectedScreenSharerIdの離脱判定(数十行下、同じ理由の
    // 5秒猶予)と同じ考え方で、猶予を置いてから本当に消えたままかを
    // 確認してから閉じるようにする。
    const timer = setTimeout(() => {
      setExpandedMedia(null);
    }, 3000);
    return () => clearTimeout(timer);
  }, [expandedMedia, remoteScreenStreams, remoteCallStreams]);

  // ---- スマホ用タッチ操作(既存のkeysDownセットに仮想キーを追加/削除するだけ) ----
  const handleTouchPress = useCallback((key: string) => {
    keysDown.current.add(key);
  }, []);
  const handleTouchRelease = useCallback((key: string) => {
    keysDown.current.delete(key);
  }, []);

  // ---- 入室後の設定変更(名前・アバター画像・在席ステータス・吹き出し) ----
  // 以前は歯車アイコン(削除済み)を押した瞬間にだけ現在値を読み込んで
  // いたが、タブバーから直接「設定」タブへ切り替えても同じフォームが
  // 開くようになったため、タブがsettingsになるたびに読み込み直す。
  useEffect(() => {
    if (sidebarTab !== "settings") return;
    const mode = getAvatarDisplayMode(selfState.current ?? {});
    setSettingsNameInput(selfState.current?.name ?? "");
    setSettingsAvatarMode(mode);
    // avatarImageはモードによって中身が変わる(アバター:スプライトの
    // フォルダパス/アイコン:アップロード画像の公開URL)ため、対応する
    // state側だけを更新する。icon→avatar→iconと行き来しても、触って
    // いない方のstateは前回の値のまま保持される。
    if (mode === "icon") {
      setSettingsIconUrl(selfState.current?.avatarImage || null);
    } else {
      setSettingsAvatar(selfState.current?.avatarImage ?? AVATAR_IMAGES[0]);
    }
    setSettingsCar(selfState.current?.carImage ?? CAR_IMAGES[0]);
    setSettingsStatus(selfState.current?.status ?? "available");
    setSettingsMessageInput(selfState.current?.message ?? "");
    setSettingsShowMessage(selfState.current?.showMessage ?? false);
    setIconUploadError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarTab]);

  // 設定タブの各項目は、以前は「保存する」ボタンを押すまでまとめて
  // 反映する方式だったが、2026-10に項目ごとの即時反映へ変更した
  // (ボタン自体を廃止)。selfState・presence(他の参加者への配信)・
  // players(自分の描画)をまとめて更新する共通処理。
  const applySelfStateUpdate = useCallback((patch: Partial<PlayerState>) => {
    if (!selfState.current) return;
    Object.assign(selfState.current, patch);
    const updated = selfState.current;
    setPlayers((prev) => ({ ...prev, [updated.id]: { ...updated } }));
    requestPresenceTrack();
  }, []);

  // アバター/アイコンの連打対策(2026-10追加)。選択・切り替え直後から
  // AVATAR_CHANGE_COOLDOWN_MSが経つまで、次の選択・切り替えを受け付け
  // ない(選択のたびに即座に反映・配信するため、連打すると短時間に大量の
  // 反映処理・DB書き込みが走ってしまうのを防ぐ)。アバター選択(①)・
  // 「アバター」⇔「アイコン」タブの切り替えの両方で共有する。
  const tryLockAvatarChange = useCallback(() => {
    const now = Date.now();
    if (now < avatarChangeLockedUntilRef.current) return false;
    avatarChangeLockedUntilRef.current = now + AVATAR_CHANGE_COOLDOWN_MS;
    setAvatarPickerLocked(true);
    window.setTimeout(() => {
      setAvatarPickerLocked(false);
    }, AVATAR_CHANGE_COOLDOWN_MS);
    return true;
  }, []);

  // 最後に選択したアバタースプライトをブラウザに記憶する(次回ロビー画面
  // 用)。保存できなくても動作自体に影響はないので失敗は無視する。
  const persistLastAvatarSprite = useCallback((avatar: string) => {
    try {
      window.localStorage.setItem("globy-last-avatar", avatar);
    } catch {
      // 保存できなくても動作自体に影響はない
    }
  }, []);

  // ①アバター: 選択したら即反映。
  const handleSelectAvatar = useCallback(
    (avatar: string) => {
      if (!tryLockAvatarChange()) return;
      setSettingsAvatar(avatar);
      setSettingsAvatarMode("avatar");
      applySelfStateUpdate({ avatarImage: avatar, avatarMode: "avatar" });
      setSelectedAvatarMode("avatar");
      persistLastAvatarSprite(avatar);
    },
    [tryLockAvatarChange, applySelfStateUpdate, persistLastAvatarSprite],
  );

  // 「アバター」「アイコン」タブの切り替え自体も即反映する(2026-10)。
  // アイコン側に画像が未設定でも、丸枠に表示名の先頭1文字を表示する
  // フォールバックがあるため、画像の有無にかかわらず切り替えてよい。
  const handleSetAvatarMode = useCallback(
    (mode: AvatarMode) => {
      if (!tryLockAvatarChange()) return;
      setSettingsAvatarMode(mode);
      if (mode === "icon") {
        applySelfStateUpdate({
          avatarMode: "icon",
          avatarImage: settingsIconUrl ?? "",
        });
      } else {
        applySelfStateUpdate({ avatarMode: "avatar", avatarImage: settingsAvatar });
      }
      saveAvatarSettings(mode, settingsIconUrl);
      setSelectedAvatarMode(mode);
      setSelectedIconUrl(settingsIconUrl);
    },
    [
      tryLockAvatarChange,
      applySelfStateUpdate,
      settingsIconUrl,
      settingsAvatar,
      saveAvatarSettings,
    ],
  );

  // ロビー画面(入室前)でのアバター選択(2026-10追加)。まだselfStateが
  // 無い(入室していない)ため、applySelfStateUpdate/DB保存は不要で、
  // handleJoin()が読むselectedAvatar/selectedAvatarModeを更新するだけで
  // よい。アバター選択の連打対策(tryLockAvatarChange)は設定タブと共有
  // する(ロビーと設定タブが同時に表示されることは無いため)。
  const handleSelectLobbyAvatar = useCallback(
    (avatar: string) => {
      if (!tryLockAvatarChange()) return;
      setSelectedAvatar(avatar);
      setSelectedAvatarMode("avatar");
      persistLastAvatarSprite(avatar);
    },
    [tryLockAvatarChange, persistLastAvatarSprite],
  );

  // ロビー画面(入室前)での「アバター」「アイコン」タブ切り替え(2026-10
  // 追加)。設定タブのhandleSetAvatarModeをそのまま使い回すと、その関数が
  // 読むsettingsIconUrlはロビーでは(このセッション内でアップロードして
  // いない限り)初期化されずnullのままのため、既にDBに保存済みのアイコン
  // (selectedIconUrl側には正しく入っている)を、タブを切り替えた瞬間に
  // null(settingsIconUrlの値)で上書き保存してしまい、既存のアイコンが
  // 消えてしまう不具合があった(2026-10報告)。ロビー専用に
  // selectedIconUrl/selectedAvatarを読み書きする版を用意する。
  const handleSetLobbyAvatarMode = useCallback(
    (mode: AvatarMode) => {
      if (!tryLockAvatarChange()) return;
      setSelectedAvatarMode(mode);
      saveAvatarSettings(mode, selectedIconUrl);
    },
    [tryLockAvatarChange, selectedIconUrl, saveAvatarSettings],
  );

  // ③車: 選択したら即反映(車の選択はこれまでもDBへは保存しておらず、
  // presence配信のみ。次回入室時は既定の車に戻る既存仕様のまま)。
  const handleSelectCar = useCallback(
    (car: string) => {
      setSettingsCar(car);
      applySelfStateUpdate({ carImage: car });
    },
    [applySelfStateUpdate],
  );

  // ⑤ステータス: 選択したら即反映。
  const handleSelectStatus = useCallback(
    (status: PresenceStatus) => {
      setSettingsStatus(status);
      // 会議室退室時・タブ復帰時に戻す先も、今回の選択で更新しておく。
      manualStatusRef.current = status;
      applySelfStateUpdate({ status });
    },
    [applySelfStateUpdate],
  );

  // ④表示名: Enterキーまたは非アクティブ(blur)になったタイミングで
  // 即反映する(1文字入力するたびに反映・配信すると負荷が大きいため)。
  const commitDisplayName = useCallback(() => {
    const name =
      settingsNameInput.trim().slice(0, DISPLAY_NAME_MAX_LENGTH) ||
      t("room.guestDefaultName", { id: selfId.current.slice(0, 4) });
    if (settingsNameInput !== name) setSettingsNameInput(name);
    if (!selfState.current || selfState.current.name === name) return;
    applySelfStateUpdate({ name });
    saveDisplayName(name);
    // 入室前画面のname入力(nameInput)は設定変更後も更新されないままだった
    // ため、同じセッション内で退出→再入室すると、この古い値でhandleJoinが
    // 再度saveDisplayNameを呼び、DBの表示名を変更前の名前へ上書きして
    // しまっていた(2026-09報告の「保存しても退出したら元に戻る」の原因)。
    // ここで同期し、次の入室画面にも直近の保存値が反映されるようにする。
    setNameInput(name);
  }, [settingsNameInput, applySelfStateUpdate, saveDisplayName, t]);

  // ⑥吹き出し: 本文はEnterまたはblurで即反映、表示チェックボックスは
  // 変更のたびに即反映。
  const commitBubbleMessage = useCallback(() => {
    const message = settingsMessageInput.trim().slice(0, MESSAGE_MAX_LENGTH);
    if (settingsMessageInput !== message) setSettingsMessageInput(message);
    if (!selfState.current || selfState.current.message === message) return;
    applySelfStateUpdate({ message });
  }, [settingsMessageInput, applySelfStateUpdate]);

  const handleToggleShowMessage = useCallback(
    (checked: boolean) => {
      setSettingsShowMessage(checked);
      applySelfStateUpdate({ showMessage: checked });
    },
    [applySelfStateUpdate],
  );

  // ②アイコンのアップロード(2026-10追加、2026-10更新で即時反映に変更)。
  // 選択した時点でStorageへアップロードし、公開URL・モードをそのまま
  // selfState/DBへ反映する。
  const handleIconFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // 同じファイルを連続で選び直せるよう、選択直後にクリアしておく。
      e.target.value = "";
      if (!file) return;
      setIconUploadError(null);
      if (
        !(USER_ICON_ALLOWED_MIME_TYPES as readonly string[]).includes(
          file.type,
        )
      ) {
        setIconUploadError(t("settings.iconInvalidType"));
        return;
      }
      if (file.size > USER_ICON_MAX_UPLOAD_BYTES) {
        setIconUploadError(t("settings.iconTooLarge"));
        return;
      }
      const userId = authUserIdRef.current;
      if (!userId) return;
      setIconUploading(true);
      try {
        const url = await uploadUserIconClient(userId, file);
        setSettingsIconUrl(url);
        setSettingsAvatarMode("icon");
        applySelfStateUpdate({ avatarImage: url, avatarMode: "icon" });
        saveAvatarSettings("icon", url);
        setSelectedAvatarMode("icon");
        setSelectedIconUrl(url);
      } catch {
        setIconUploadError(t("settings.iconUploadFailed"));
      } finally {
        setIconUploading(false);
      }
    },
    [t, applySelfStateUpdate, saveAvatarSettings],
  );

  // ②アイコンの削除。確認ポップアップで「はい」が押されたときに呼ぶ。
  // Storageの実ファイルを削除したうえで、アイコンモードのまま丸枠に
  // 表示名の先頭1文字を表示するフォールバック表示へ即座に切り替える
  // (Avatar.tsxのisIconMode分岐を参照。アバタースプライトへは戻さない)。
  const handleDeleteIconConfirm = useCallback(() => {
    setShowDeleteIconConfirm(false);
    const userId = authUserIdRef.current;
    if (userId) {
      void deleteUserIconClient(userId).catch((error) => {
        // eslint-disable-next-line no-console
        console.error("アイコン画像の削除に失敗しました", error);
      });
    }
    setSettingsIconUrl(null);
    applySelfStateUpdate({ avatarImage: "", avatarMode: "icon" });
    saveAvatarSettings("icon", null);
    setSelectedAvatarMode("icon");
    setSelectedIconUrl(null);
  }, [applySelfStateUpdate, saveAvatarSettings]);

  // ②-2(2026-11追加)。ロビーの「ロゴ」のまとまりの表示判定・プレビュー
  // 用。lobbyLogoZonesCountはテンプレートの区画数(0なら編集画面でロゴを
  // 登録できないため、ロビーのまとまり自体を出さない)、lobbyDefaultLogo
  // ImageUrlはテンプレート標準のロゴ、lobbyRoomLogoImageUrl/lobbyRoomPlan
  // はget_room_logo_info(ルーム単位、rooms.logo_image_url)の結果。
  const [lobbyLogoZonesCount, setLobbyLogoZonesCount] = useState(0);
  const [lobbyDefaultLogoImageUrl, setLobbyDefaultLogoImageUrl] = useState<
    string | null
  >(null);
  const [lobbyRoomLogoImageUrl, setLobbyRoomLogoImageUrl] = useState<
    string | null
  >(null);
  const [lobbyRoomPlan, setLobbyRoomPlan] = useState<PlanId | null>(null);
  const [roomLogoUploading, setRoomLogoUploading] = useState(false);
  const [roomLogoError, setRoomLogoError] = useState<string | null>(null);
  const [showResetRoomLogoConfirm, setShowResetRoomLogoConfirm] =
    useState(false);
  const [resettingRoomLogo, setResettingRoomLogo] = useState(false);

  // ②-2 ロビーでのロゴ差し替え(2026-11追加)。選択した時点でアップロード
  // ・サーバー側の変換・保存までを一度に行う(アイコンアップロードと同じ
  // 即時反映の方針)。成功したらプレビューをすぐ新しいロゴにする。
  const handleRoomLogoFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // 同じファイルを連続で選び直せるよう、選択直後にクリアしておく。
      e.target.value = "";
      if (!file) return;
      const room = rooms[0];
      if (!room) return;
      setRoomLogoError(null);
      setRoomLogoUploading(true);
      try {
        const rawPath = await uploadRoomLogoRawImageClient(room.id, file);
        const result = await replaceRoomLogo(room.id, rawPath);
        if (!result.ok) {
          setRoomLogoError(result.error);
          return;
        }
        setLobbyRoomLogoImageUrl(result.url);
      } catch (err) {
        setRoomLogoError(
          err instanceof Error
            ? err.message
            : "画像のアップロードに失敗しました",
        );
      } finally {
        setRoomLogoUploading(false);
      }
    },
    [rooms],
  );

  // ②-2。「デフォルトに戻す」確認ポップアップで「はい」が押されたときに
  // 呼ぶ。成功したらプレビューをテンプレートのロゴに戻す。
  const handleResetRoomLogoConfirm = useCallback(async () => {
    const room = rooms[0];
    if (!room) return;
    setResettingRoomLogo(true);
    setRoomLogoError(null);
    const result = await resetRoomLogo(room.id);
    setResettingRoomLogo(false);
    if (!result.ok) {
      setRoomLogoError(result.error);
      return;
    }
    setLobbyRoomLogoImageUrl(null);
    setShowResetRoomLogoConfirm(false);
  }, [rooms]);

  // ②-2。確認ポップアップをEscキーで閉じる(components/AvatarSpace.tsxの
  // dmContextMenu用と同じ書き方)。解除処理中は閉じない。
  useEffect(() => {
    if (!showResetRoomLogoConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !resettingRoomLogo) {
        setShowResetRoomLogoConfirm(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showResetRoomLogoConfirm, resettingRoomLogo]);

  // 入室の仕組みの作り替え 段階E-5-1(2026-11-24)。左のカード一覧の
  // 全カードの在室人数を出すため、roomsの1件だけでなくroomListResultの
  // 全カード(自分のルーム・古いゲストの特例カード・メンバーの全ルーム)
  // 分のroomIdを対象にする(roomListResult未指定の古い経路は、従来通り
  // roomsの1件だけを対象にする)。重複(roomsの対象がroomListResultの
  // カードにも含まれる場合など)は1本の購読にまとめる。
  const previewRoomIds = useMemo(() => {
    const ids = new Set<string>();
    if (roomListResult) {
      for (const card of collectRoomListCards(roomListResult)) {
        if (card.roomId) ids.add(card.roomId);
      }
    }
    for (const room of rooms) {
      ids.add(room.id);
    }
    return Array.from(ids);
  }, [roomListResult, rooms]);

  // 入室前の画面にいる間、ルームのRealtimeチャンネルにpresence観測者として
  // 接続し、プレビュー表示用のオンライン人数を取得する(入室後は不要なので
  // joinedになったら購読解除する)。観測者は.track()を呼ばない(sync
  // イベントの受信のみ)ため、見ている本人が相手のpresenceに「在室中」
  // として現れることはない(2026-11-24確認)。
  useEffect(() => {
    if (joined || previewRoomIds.length === 0) return;
    const channels = previewRoomIds.map((roomId) => {
      const channel = supabase.channel(`avatar-room-${roomId}`, {
        config: { presence: { key: `observer-${randomId()}` } },
      });
      channel
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState();
          setRoomOnlineCounts((prev) => ({
            ...prev,
            [roomId]: Object.keys(state).length,
          }));
        })
        .subscribe();
      return channel;
    });

    return () => {
      channels.forEach((channel) => supabase.removeChannel(channel));
    };
  }, [joined, previewRoomIds, supabase]);

  // 入室前ロビー画面のプレビュー画像・ルーム名を常に最新化する
  // (2026-09報告)。roomsはapp/page.tsxがページ表示時に1回だけ取得した
  // スナップショットのため、管理者がロビー待機中にルームデザインを変更
  // すると、入室後の表示(別途fetchし直すよう修正済み)はともかく、この
  // 入室前プレビューのサムネイル・ルーム名はpropsの古い値のまま変化せず、
  // 入退室してもブラウザを再読み込みするまで直らなかった。ロビー画面に
  // 戻ってくるたび(=joinedがfalseになるたび)にDBから最新のname/
  // preview_imageを取り直す。
  const [lobbyRoomInfo, setLobbyRoomInfo] = useState<{
    name: string;
    previewImage: string;
  } | null>(null);
  useEffect(() => {
    if (joined) return;
    const room = rooms[0];
    if (!room) return;
    // ②-2の追加指摘(2026-11-26)。カードを切り替えた時、前のルームの
    // ロゴ関連の値が一瞬残らないよう、取得し直す前にリセットする。
    setLobbyLogoZonesCount(0);
    setLobbyDefaultLogoImageUrl(null);
    setLobbyRoomLogoImageUrl(null);
    setLobbyRoomPlan(null);
    setRoomLogoError(null);
    let cancelled = false;
    (async () => {
      const { data } = isMemberEntry
        ? await (async () => {
            // 入室の仕組みの作り替え 段階D-2。メンバーとして入った人の経路。
            const res = await supabase.rpc("get_member_room_entry", {
              p_room_id: room.id,
            });
            const matched = (
              res.data as
                | Array<{
                    template_id: string | null;
                    room_name: string;
                    preview_image: string;
                  }>
                | null
            )?.[0];
            return {
              data: matched
                ? {
                    template_id: matched.template_id,
                    name: matched.room_name,
                    preview_image: matched.preview_image,
                  }
                : null,
            };
          })()
        : await supabase
            .from("rooms")
            .select("template_id, name, preview_image")
            .eq("id", room.id)
            .maybeSingle();
      if (cancelled || !data) return;
      // ルーム名・プレビュー画像は、ルーム自体のname/preview_image列
      // (テンプレート機能導入前の名残/紐付け時点のスナップショット)では
      // なく、現在紐づいているテンプレートの最新のname/background_image_url
      // を優先する(app/page.tsxのapplyTemplateNameToRoomsと同じ考え方。
      // ここは入室前ロビーの表示を常に最新化するための別経路の取得処理の
      // ため、同じ解決ロジックを重複して持つ必要がある)。
      let name = data.name;
      let previewImage = data.preview_image;
      if (data.template_id) {
        const { data: template } = await supabase
          .from("templates")
          .select(
            "name, background_image_url, thumbnail_image_url, logo_zones, default_logo_image_url",
          )
          .eq("id", data.template_id)
          .maybeSingle();
        if (!cancelled && template?.name) name = template.name;
        if (!cancelled) {
          const resolvedPreview =
            template?.thumbnail_image_url ?? template?.background_image_url;
          if (resolvedPreview) previewImage = resolvedPreview;
        }
        if (!cancelled) {
          setLobbyLogoZonesCount(
            Array.isArray(template?.logo_zones)
              ? template.logo_zones.length
              : 0,
          );
          setLobbyDefaultLogoImageUrl(template?.default_logo_image_url ?? null);
        }
      }
      if (cancelled) return;
      setLobbyRoomInfo({ name, previewImage });

      // ②-2(2026-11追加)。持ち主でもメンバーでも呼んでよい
      // (get_room_logo_info自身が入れる条件を持つ)。失敗してもロビーの
      // 表示自体は止めない(ロゴのまとまりは出ない、またはテンプレートの
      // ロゴのプレビューにならないだけ)。
      try {
        const { data: logoInfoRows, error: logoInfoError } =
          await supabase.rpc("get_room_logo_info", { p_room_id: room.id });
        if (logoInfoError) {
          // eslint-disable-next-line no-console
          console.error("ロビーのロゴ情報の取得に失敗しました", logoInfoError);
        } else if (!cancelled) {
          const logoInfo = (
            logoInfoRows as
              | Array<{ logo_image_url: string | null; plan: string | null }>
              | null
          )?.[0];
          setLobbyRoomLogoImageUrl(logoInfo?.logo_image_url ?? null);
          setLobbyRoomPlan((logoInfo?.plan as PlanId | undefined) ?? null);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("ロビーのロゴ情報の取得に失敗しました", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joined, rooms, isMemberEntry, supabase]);

  // ---- 入室前:ルームプレビュー(選択不可)・アバター選択・名前入力 ----
  // F-2でルーム選択画面を廃止し、ログイン後は直接この画面へ来る。
  if (!joined) {
    const room = rooms[0]
      ? {
          ...rooms[0],
          name: lobbyRoomInfo?.name ?? rooms[0].name,
          previewImage: lobbyRoomInfo?.previewImage ?? rooms[0].previewImage,
        }
      : undefined;
    // 段階E-5-1bの見直し(2026-11-25)。左サイドバーの見出し決定用。
    // roomListResultのカード一覧(自分のルーム・古いゲストの特例カード・
    // メンバーの全ルーム)から、今選んでいるroomと同じroomIdのカードを
    // 探す(roomListResult未指定の古い経路では常に見つからず、従来どおり
    // ルーム名を見出しにする)。
    const matchedRoomCard = roomListResult
      ? collectRoomListCards(roomListResult).find((c) => c.roomId === room?.id)
      : undefined;
    // メンテナンス予告・入室ブロック(2026-09追加)。マスターは期間中も
    // 通常通り入室できる(他人の招待URLを閲覧中のviewOnlyではisMasterが
    // 常にfalseになるため、そちらは対象外にならない=ブロック対象になる)。
    const maintenancePublished =
      isMaintenanceScheduled(maintenance) || isMaintenanceActive(maintenance);
    const maintenanceBlocking = isMaintenanceActive(maintenance) && !isMaster;
    // ②-2(2026-11追加、2026-11-26見直し)。ロビーの「ルーム内ロゴ」の
    // まとまりを出す条件:自分のルームであること・テンプレートに区画が
    // 1つ以上あること、の2つがそろった時だけ(プランは条件から外した)。
    // 差し替えができるかどうか(standard・pro)は別にroomLogoCanEditで
    // 持ち、free・light(プランが読めなかった場合も含む)では枠は出すが
    // 押せない表示にする。
    const roomLogoSectionEnabled =
      matchedRoomCard?.kind === "own" && lobbyLogoZonesCount > 0;
    const roomLogoCanEdit =
      !!lobbyRoomPlan && !!PLANS[lobbyRoomPlan]?.roomLogoEnabled;
    return (
      <div className="flex h-full w-full flex-col overflow-hidden bg-slate-900">
        {/* 段階E-5-1b(2026-11-25)。ヘッダーの帯は画面の端から端まで
            (会議室の中と同じ見た目、変更なし)。1440px中央寄せの対象は
            右の広い場所(カード一覧、下記RoomListSidebar側)だけにする
            (左の380px固定サイドバーは画面端に固定するため、この行自体には
            max-wを付けない)。 */}
        <GlobyHeaderBar />
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden md:flex-row">
          {/* 入室の仕組みの作り替え 段階E-5-1b(2026-11-25)。左(スマホでは
              下)の380px固定サイドバー。入室の操作(ルーム名・お知らせ・
              アバター/アイコン・名前・入室ボタン・マスターへ・ログアウト)
              はすべてこの中に移した(見た目だけの変更。状態・ロジックは
              AvatarSpace本体のまま、propsで渡すだけ)。roomListResult
              未指定の場合でも、このサイドバー自体は従来の右パネルと
              同じ役割のため常に出す。 */}
          <RoomJoinSidebar
            room={room}
            roomCardKind={matchedRoomCard?.kind}
            roomOwnerDisplayName={matchedRoomCard?.ownerDisplayName}
            onlineCount={room ? roomOnlineCounts[room.id] : undefined}
            maxPeoplePerRoom={maxPeoplePerRoom}
            maintenancePublished={maintenancePublished}
            maintenanceBlocking={maintenanceBlocking}
            maintenance={maintenance}
            roomJoinError={roomJoinError}
            billingNotice={billingNotice}
            selectedAvatarMode={selectedAvatarMode}
            avatarPickerLocked={avatarPickerLocked}
            onSetAvatarMode={handleSetLobbyAvatarMode}
            selectedAvatar={selectedAvatar}
            onSelectAvatar={handleSelectLobbyAvatar}
            selectedIconUrl={selectedIconUrl}
            iconUploading={iconUploading}
            iconUploadError={iconUploadError}
            onIconFileChange={handleIconFileChange}
            onRequestDeleteIcon={() => setShowDeleteIconConfirm(true)}
            nameInput={nameInput}
            onNameInputChange={setNameInput}
            onJoin={handleJoin}
            isJoining={isJoining}
            isRoomSwitchPending={isRoomSwitchPending}
            showMasterPanelLink={showMasterPanelLink}
            onGoToMaster={handleGoToMasterButtonClick}
            isStoppingRecording={isStoppingRecording}
            onLogout={handleLogoutButtonClick}
            isLoggingOut={isLoggingOut}
            roomLogoEnabled={roomLogoSectionEnabled}
            roomLogoCanEdit={roomLogoCanEdit}
            roomLogoPreviewUrl={
              roomLogoCanEdit
                ? lobbyRoomLogoImageUrl ?? lobbyDefaultLogoImageUrl
                : lobbyDefaultLogoImageUrl
            }
            hasOwnRoomLogo={roomLogoCanEdit && !!lobbyRoomLogoImageUrl}
            roomLogoUploading={roomLogoUploading}
            roomLogoError={roomLogoError}
            onRoomLogoFileChange={handleRoomLogoFileChange}
            onRequestResetRoomLogo={() => setShowResetRoomLogoConfirm(true)}
            t={t}
          />
          {/* 右(スマホでは上)の広い場所:ルームのカード一覧
              (components/RoomListSidebar.tsx、中身は変更なし)。
              1440px中央寄せ・スマホでの表示順(カードが先)はRoomListSidebar
              側のクラスで制御する(段階E-5-1b、2026-11-25)。roomListResult
              未指定の古い経路では一覧自体を出さない(従来通り)。 */}
          {roomListResult && (
            <RoomListSidebar
              result={roomListResult}
              selectedRoomId={room?.id ?? null}
              pendingRoomId={pendingRoomId}
              onlineCounts={roomOnlineCounts}
              onSelectRoom={handleSelectRoomCard}
              t={t}
            />
          )}
        </div>

        {/* アイコン削除の確認モーダル。入室後の画面とは別のreturn文の
            ため、showDeleteIconConfirm/handleDeleteIconConfirm自体は
            共有しつつ、ロビー側にも同じモーダルを置く(無いと「削除」を
            押しても何も表示されず、入室後に突然ポップアップが出てしまう)。
            段階E-5-1b(2026-11-25)でも位置・内容は変更していない。 */}
        {showDeleteIconConfirm && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
            <div className="w-full max-w-xs rounded-xl bg-white p-5 shadow-xl">
              <p className="mb-4 text-left text-sm font-semibold text-slate-800">
                {t("settings.iconDeleteConfirm")}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowDeleteIconConfirm(false)}
                  className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
                >
                  {t("common.no")}
                </button>
                <button
                  onClick={handleDeleteIconConfirm}
                  className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-500"
                >
                  {t("common.yes")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ②-2(2026-11追加)。「デフォルトに戻す」の確認ダイアログ。見た目は
            components/RoomListSidebar.tsxの「一覧から外す」の確認ダイアログ
            と同じにする。外側のクリックで閉じる(RoomListSidebar側には無い
            挙動だが、今回の指示でこちらには追加する)。 */}
        {showResetRoomLogoConfirm && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4"
            onClick={() => !resettingRoomLogo && setShowResetRoomLogoConfirm(false)}
          >
            <div
              className="w-full max-w-xs rounded-xl bg-white p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="mb-4 text-left text-sm font-semibold text-slate-800">
                {t("lobby.resetRoomLogoConfirm")}
              </p>
              {roomLogoError && (
                <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                  {roomLogoError}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => setShowResetRoomLogoConfirm(false)}
                  disabled={resettingRoomLogo}
                  className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {t("common.no")}
                </button>
                <button
                  onClick={handleResetRoomLogoConfirm}
                  disabled={resettingRoomLogo}
                  className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {t("common.yes")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ②-2(2026-11追加)。会議室の区画に実際に表示するロゴ。standard・pro
  // でルームのロゴが設定されていればそれを優先、それ以外はテンプレート
  // 標準のロゴ(defaultLogoImageUrl)。
  const effectiveLogoImageUrl =
    roomPlanForLogo &&
    PLANS[roomPlanForLogo]?.roomLogoEnabled &&
    roomLogoImageUrl
      ? roomLogoImageUrl
      : defaultLogoImageUrl;

  const playerList = Object.values(players);

  // 「チャット」タブに表示する未読合計(DM+グループ)。
  const chatThreadsTotalUnreadCount = chatThreads.reduce(
    (sum, t) => sum + t.unreadCount,
    0,
  );
  const mentionsUnreadCount = mentions.filter((m) => !m.readAt).length;

  // 同じ会議室にいる(=近接判定 eligiblePeerIds を満たす)、画面共有中の
  // 相手。排他制御により同じ会議室内では常に0〜1人になる
  // (startScreenShare/screen-share-claim参照)。自動視聴のため、ライブ
  // 映像(remoteScreenStreams)は常にこの相手のものが届く(静止画
  // プレビューは届くまでの一時的な代替)。
  const eligibleSetForMeetingView = new Set(eligiblePeerIds);
  const visibleScreenShares = playerList.filter(
    (p) =>
      p.id !== selfId.current &&
      p.sharingScreen &&
      eligibleSetForMeetingView.has(p.id),
  );

  // 同じ会議室にいる、自分以外の相手(常時表示プレビュー行・会議画面
  // モーダルで共通利用)。「会議画面」機能は既存の近接判定
  // (eligiblePeerIds、同じ会議室にいるか・近くにいるか)をそのまま使い、
  // 会議室の外の人には一切影響しない。
  const otherPlayers = playerList.filter(
    (p) => p.id !== selfId.current && eligibleSetForMeetingView.has(p.id),
  );
  // 会議画面モーダルの均等グリッド(画面共有が無い時)のレイアウト計算。
  // 参加人数(自分含む)から列数・行数を決め(2人→2列×1行、5人→3列×2行、
  // 9人→3列×3行、のようにできるだけ隙間なく並ぶ「ギャラリービュー」の
  // 標準的な算出方法)、4:3のアスペクト比を保ったまま、モーダルの実測
  // サイズ(meetingGridContainerSize、ResizeObserverで計測)にちょうど
  // 収まるタイル寸法を、幅基準・高さ基準のどちらか厳しい方に合わせて
  // 決める。
  const meetingGridParticipantCount = otherPlayers.length + 1;
  const meetingGridCols = Math.max(
    1,
    Math.ceil(Math.sqrt(meetingGridParticipantCount)),
  );
  const meetingGridRows = Math.max(
    1,
    Math.ceil(meetingGridParticipantCount / meetingGridCols),
  );
  const MEETING_GRID_GAP = 12; // Tailwindのgap-3(0.75rem)と揃える
  const MEETING_TILE_ASPECT = 4 / 3;
  const meetingGridAvailableWidth = Math.max(
    0,
    meetingGridContainerSize.width - MEETING_GRID_GAP * (meetingGridCols - 1),
  );
  const meetingGridAvailableHeight = Math.max(
    0,
    meetingGridContainerSize.height - MEETING_GRID_GAP * (meetingGridRows - 1),
  );
  let meetingTileWidth = 210;
  let meetingTileHeight = 140;
  if (meetingGridAvailableWidth > 0 && meetingGridAvailableHeight > 0) {
    const widthBasedTileWidth = meetingGridAvailableWidth / meetingGridCols;
    const widthBasedTileHeight = widthBasedTileWidth / MEETING_TILE_ASPECT;
    if (widthBasedTileHeight * meetingGridRows <= meetingGridAvailableHeight) {
      meetingTileWidth = widthBasedTileWidth;
      meetingTileHeight = widthBasedTileHeight;
    } else {
      meetingTileHeight = meetingGridAvailableHeight / meetingGridRows;
      meetingTileWidth = meetingTileHeight * MEETING_TILE_ASPECT;
    }
  }

  // 会議室の外(selfInMeetingRoom=false)の常時表示プレビュー行用:
  // 以前の挙動通り、実際にビデオ通話中でライブ映像を受信できている
  // 相手だけを対象にする(プレースホルダーは表示しない)。
  const activeOtherVideoCalls = otherPlayers.filter(
    (p) => p.inCall && remoteCallStreams[p.id],
  );

  // 会議画面モーダルで大きく表示する画面共有者(自分自身の共有も含めて
  // 1人に定まる。排他制御により部屋につき常に0〜1人)。
  const activeSharerId = screenSharing
    ? selfId.current
    : (visibleScreenShares[0]?.id ?? null);
  const activeSharerName = screenSharing
    ? t("videoCall.you")
    : (visibleScreenShares[0]?.name ?? "");
  const activeSharerStream = screenSharing
    ? screenStreamRef.current
    : activeSharerId
      ? remoteScreenStreams[activeSharerId]
      : undefined;
  const activeSharerPreviewImage = activeSharerId
    ? screenPreviewImages[activeSharerId]
    : undefined;

  // ---- カメラ計算:自分を画面中央に固定し、端では止めてアイコン側が動くようにする ----
  // スマホ(画面幅が狭い)場合は少し縮小(ズームアウト)して周囲が見えるようにする。
  const selfPlayer = players[selfId.current];
  const selfZoneKind = selfPlayer?.meetingZoneId
    ? meetingZones.find((z) => z.id === selfPlayer.meetingZoneId)?.kind
    : undefined;
  // 作業エリア内かどうか(マイク・ビデオ通話・画面共有ボタンをグレーアウトするため)。
  const selfInWorkZone = selfZoneKind === "work";
  // 会議室・ミーティングエリア・全体アナウンスエリアのいずれかにいるか
  // どうか。これらのエリアはエリア全体が音声の届く範囲になるため、
  // 距離ベースの近接サークル(緑円)は意味を持たない=表示しない
  // (2026-09報告)。エリアを出れば、マイク・ビデオ通話のいずれかが
  // ONの場合に限り通常通り近接サークルを表示する。
  const selfInAreaWideVoiceZone =
    selfZoneKind === "conference" ||
    selfZoneKind === "meeting" ||
    selfZoneKind === "announcement";
  // 「会議室」(kind: conference)に今いるかどうか。「会議画面」機能の
  // 常時表示プレビュー(会議室スタイル)・画面共有の排他制御はすべて
  // このフラグで判定する。ミーティングエリア(kind: meeting)は通話・
  // 画面共有が繋がる相手の範囲こそエリア内限定になるが、見た目・挙動は
  // 通常の近接判定(緑サークル)と全く同じにする(会議室スタイルの
  // プレビュー・排他制御は持ち込まない、2026-09報告)。
  const selfInMeetingRoom = isConferenceZone(selfPlayer?.meetingZoneId);
  // 施錠機能があるのは「会議室」(kind: conference)のみ(kind: meetingには
  // 無い、既存の地図上の鍵アイコンと同じ条件)。会議モードのプレビュー
  // エリアにも同じ鍵アイコンを出すための算出。
  const selfConferenceZone = meetingZones.find(
    (z) => z.id === selfPlayer?.meetingZoneId && z.kind === "conference",
  );
  const selfConferenceZoneLocker = selfConferenceZone
    ? getConferenceZoneLocker(selfConferenceZone.id, players)
    : undefined;
  // VideoTileの文字起こし準備状況バッジ用(2026-10追加)。"idle"/"error"の
  // 場合はバッジを出さないのでundefinedにする。
  const selfTranscriptionStatus =
    sherpaStatus === "downloading" ||
    sherpaStatus === "initializing" ||
    sherpaStatus === "ready"
      ? sherpaStatus
      : undefined;
  const normalScale = viewport.width > 0 && viewport.width < 640 ? 0.7 : 1;
  let mapScale = normalScale;
  let cameraX = 0;
  let cameraY = 0;
  if (isFullMapView) {
    // 全体表示(2026-12追加)。rAFループ側と同じcomputeFullMapCamera()で
    // 範囲に収め直す(初回描画・isFullMapView切り替え直後の見た目用で、
    // 以降は毎フレームrAFループ側が上書きする)。
    const fullMapRange = getFullMapRange(cameraBoundary, mapSize);
    const { fitScale, maxScale } = getFullMapScaleBounds(
      fullMapRange,
      viewport.width,
      viewport.height,
      normalScale,
    );
    mapScale = Math.min(Math.max(fullMapScaleRef.current, fitScale), maxScale);
    const fullMapCamera = computeFullMapCamera(
      mapScale,
      fullMapCameraRef.current.x,
      fullMapCameraRef.current.y,
      fullMapRange,
      viewport.width,
      viewport.height,
    );
    cameraX = fullMapCamera.x;
    cameraY = fullMapCamera.y;
  } else {
    const effectiveViewportWidth = viewport.width / mapScale;
    const effectiveViewportHeight = viewport.height / mapScale;
    // カメラ境界(2026-10追加)。移動ループ内の実装と同じ考え方(未設定なら
    // mapSize=背景画像全体がそのまま範囲になる)。アバター自身が境界の外
    // (X・Yのどちらか一方でも範囲外)にいる間は、一時的にmapSize基準
    // (境界なし)へフォールバックする(2026-10報告: 軸ごとに個別判定すると、
    // 横方向だけ境界の外に出ても縦方向の境界が残ってしまっていた)。
    const insideBoundary =
      !!cameraBoundary &&
      !!selfPlayer &&
      selfPlayer.x >= cameraBoundary.x &&
      selfPlayer.x <= cameraBoundary.x + cameraBoundary.width &&
      selfPlayer.y >= cameraBoundary.y &&
      selfPlayer.y <= cameraBoundary.y + cameraBoundary.height;
    const cameraMinX = insideBoundary ? cameraBoundary!.x : 0;
    const cameraMinY = insideBoundary ? cameraBoundary!.y : 0;
    const maxCameraX = Math.max(
      (insideBoundary
        ? cameraBoundary!.x + cameraBoundary!.width
        : mapSize.width) - effectiveViewportWidth,
      cameraMinX,
    );
    const maxCameraY = Math.max(
      (insideBoundary
        ? cameraBoundary!.y + cameraBoundary!.height
        : mapSize.height) - effectiveViewportHeight,
      cameraMinY,
    );
    cameraX = selfPlayer
      ? Math.min(
          Math.max(selfPlayer.x - effectiveViewportWidth / 2, cameraMinX),
          maxCameraX,
        )
      : 0;
    cameraY = selfPlayer
      ? Math.min(
          Math.max(selfPlayer.y - effectiveViewportHeight / 2, cameraMinY),
          maxCameraY,
        )
      : 0;
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-slate-800">
      {/* 入室直後のアバタースプライト読み込み中はこのオーバーレイで画面全体を
          覆い、下の移動ボタン等へのタップも吸収する(キーボード操作は
          移動ループ側のassetsReadyRefチェックでロックしている)。 */}
      {!assetsReady && (
        <div className="pointer-events-auto absolute inset-0 z-[9999] flex flex-col items-center justify-center gap-3 bg-slate-900/90 text-white">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/30 border-t-white" />
          <p className="text-sm">{t("room.assetsLoading")}</p>
        </div>
      )}
      {/* ヘッダー */}
      <div className="flex h-16 min-w-0 items-center justify-between gap-2 border-b border-slate-700 bg-slate-900 px-4 text-white">
        {/* 段階E-5-1の見直し(2026-11-24)。ロゴ部分を共有部品化
            (components/GlobyLogo.tsx)。見た目は変えていない。 */}
        <GlobyLogo />

        {/* 右側:テキスト情報(幅が足りない時だけ横スクロールで隠れてよい)と、
      操作アイコン(常に全部見える必要がある)を別グループに分ける。
      同じスクロール領域に入れてしまうと、幅が足りない時にアイコンごと
      スクロール範囲の外に出てしまい、⚙️などが見えなくなることがあったため。 */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {/* 「オンライン: X人」表示は廃止した。代わりの「会議モード」
              ボタンはヘッダーではなく、アバター空間エリア(containerRef)の
              上部中央に独立したフローティング表示として置く
              (2026-09報告により変更。詳細はcontainerRef内のJSX参照)。 */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {recordingStopProgressPercent !== null && (
              <span
                className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white shadow"
                title={t("recording.savingLocallyTitle")}
              >
                {t("recording.savingProgress", {
                  percent: String(recordingStopProgressPercent),
                })}
              </span>
            )}
            <div className="flex shrink-0 flex-col items-center">
              <AnnouncementButton
                enabled={announcementOn}
                onClick={handleAnnouncementButtonClick}
                disabled={selfInWorkZone || selfInMeetingRoom}
              />
            </div>
            <div className="flex shrink-0 flex-col items-center">
              <MicButton
                enabled={micEnabled}
                onClick={toggleMic}
                disabled={selfInWorkZone}
              />
              {voiceCallRemainingSeconds !== null && (
                <span
                  className={`mt-0.5 inline text-[9px] leading-none ${
                    voiceCallRemainingSeconds <= 0
                      ? "text-red-400"
                      : "text-slate-400"
                  }`}
                  title={t("recording.remainingVoiceTitle")}
                >
                  {t("recording.remainingVoice", {
                    time: formatRemainingTime(voiceCallRemainingSeconds, locale),
                  })}
                </span>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-center">
              <ScreenShareButton
                enabled={screenSharing}
                onClick={toggleScreenShare}
                disabled={selfInWorkZone}
              />
              {screenShareRemainingSeconds !== null && (
                <span
                  className={`mt-0.5 inline text-[9px] leading-none ${
                    screenShareRemainingSeconds <= 0
                      ? "text-red-400"
                      : "text-slate-400"
                  }`}
                  title={t("recording.remainingScreenShareTitle")}
                >
                  {t("recording.remainingVoice", {
                    time: formatRemainingTime(screenShareRemainingSeconds, locale),
                  })}
                </span>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-center">
              <VideoCallButton
                enabled={inCall}
                onClick={toggleVideoCall}
                disabled={selfInWorkZone}
              />
              {videoCallRemainingSeconds !== null && (
                <span
                  className={`mt-0.5 inline text-[9px] leading-none ${
                    videoCallRemainingSeconds <= 0
                      ? "text-red-400"
                      : "text-slate-400"
                  }`}
                  title={t("recording.remainingVideoCallTitle")}
                >
                  {t("recording.remainingVoice", {
                    time: formatRemainingTime(videoCallRemainingSeconds, locale),
                  })}
                </span>
              )}
            </div>
            <div className="shrink-0">
              <LeaveRoomButton onClick={handleLeaveRoomButtonClick} />
            </div>
            {/* チャットは左サイドバーの参加者一覧に統合したため、ここには
                アイコンを置かない(未読の有無はハンバーガーボタン側に
                表示する)。設定アイコンはサイドバーの「自分」欄に移動した */}
            {/* スマホのみ表示するハンバーガーボタン(未読DMがあれば赤丸を表示) */}
            <div className="relative shrink-0 sm:hidden">
              <button
                onClick={() => setShowParticipants((v) => !v)}
                className="rounded p-1.5 hover:bg-white/10"
                aria-label={t("room.hangerAria")}
              >
                <span className="mb-1 block h-0.5 w-5 bg-white" />
                <span className="mb-1 block h-0.5 w-5 bg-white" />
                <span className="block h-0.5 w-5 bg-white" />
              </button>
              {Object.values(unreadFromPeers).some(Boolean) && (
                <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-red-500" />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* マイク許可エラーの通知 */}
      {micError && (
        <div className="bg-red-900/80 px-4 py-2 text-center text-xs text-red-100">
          {micError}
        </div>
      )}
      {shareError && (
        <div className="bg-red-900/80 px-4 py-2 text-center text-xs text-red-100">
          {shareError}
        </div>
      )}
      {callError && (
        <div className="bg-red-900/80 px-4 py-2 text-center text-xs text-red-100">
          {callError}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* マップ:表示領域は固定し、中の世界をtransformで動かしてカメラ追従を実現。
            transformの更新は毎フレームDOM操作で行うため、ここでは初期値のみ指定する。
            flexアイテムはデフォルトでmin-width/min-height: autoになり、中身が
            大きいと縮まず親を押し広げてしまうことがあるため、min-w-0/min-h-0で
            明示的に「縮んでよい」ことを指定しておく(中身のworldRefはposition:
            absoluteなので通常は影響しないはずだが、念のための保険)。 */}
        <div
          ref={containerRef}
          className="relative min-w-0 flex-1 overflow-hidden bg-slate-700 sm:order-3"
          style={{ touchAction: isFullMapView ? "none" : undefined }}
          onPointerDown={handleFullMapPointerDown}
          onPointerMove={handleFullMapPointerMove}
          onPointerUp={handleFullMapPointerEnd}
          onPointerCancel={handleFullMapPointerEnd}
        >
          {/* 実際のテンプレート(背景画像・障害物・ミーティングエリア)を
              DBから取得し終えるまで、下のworldRefが初期値(DEFAULT_OBSTACLES/
              DEFAULT_MEETING_ZONES、汎用のダミーレイアウト)のまま一瞬表示
              されてしまっていた(2026-09報告)。マップ本体はそのまま
              (ref・エフェクト等を維持するため)アンマウントせず、読み込み中は
              このオーバーレイで覆って見せないようにする。 */}
          {!templateLoaded && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-800">
              <p className="text-sm text-slate-300">{t("room.mapLoading")}</p>
            </div>
          )}

          {/* リアルタイム字幕(テロップ)表示は、一度廃止した後ユーザー
              要望で「会議モード」モーダル側(meetingViewOpen、閉じる
              ボタンの左上)に再追加した。ここ(常時表示のアバター空間)
              には表示しない。 */}

          {/* 「会議モード」ボタン(旧「会議画面」。2026-09報告により
              ヘッダーからアバター空間エリアの上部中央へ移動し、名称も
              変更した)。ビデオプレビュー行(下記、常時表示プレビュー行)
              の外側(その下)に来るよう、プレビュー行の高さ(タイル140px+
              上下パディング16px=156px)より少し下に配置する。会議室
              (ミーティングエリア)に入室している間だけ表示する。 */}
          {!meetingViewOpen && selfInMeetingRoom && (
            <div className="absolute left-1/2 top-[164px] z-30 -translate-x-1/2 rounded-lg bg-black/50 p-1.5">
              <button
                onClick={() => {
                  setMeetingViewOpen(true);
                  setScreenAreaZoom(1);
                }}
                className="shrink-0 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                {t("recording.meetingMode")}
              </button>
            </div>
          )}

          {/* 常時表示プレビュー行(会議室にいる間のみ。自分・同じ会議室に
              いる相手を対象に、ビデオOFFでも黒背景+名前で常時表示する
              (210×140)。人数が多い場合は横スクロールする。「会議画面」
              モーダルを開いている間はこちらを隠す(モーダル側に同種の
              表示を出す)。以前はサイドバーと横並びの上部バーとして画面
              全幅に表示していたため、サイドバーの上に覆いかぶさって
              見えていた(2026-09報告)。アバター空間(このcontainerRef)の
              上部に浮かせるabsoluteオーバーレイに変更し、サイドバーの
              右側(=アバター空間の幅の中)だけに収まるようにした。 */}
          {!meetingViewOpen && selfInMeetingRoom && (
            <div className="absolute left-0 right-0 top-0 z-20 flex items-start gap-2 overflow-x-auto bg-slate-900/80 px-3 py-2">
              {/* 会議室(conference)の施錠アイコン(2026-09追加)。地図上の
                  ゾーンの鍵アイコンと、このプレビュー行の位置が画面上で
                  たまたま重なって見えることがあったため(2026-09報告)、
                  このプレビュー行専用の余白を確保して置く。地図上のものと
                  全く同じhandleLockIconClick/判定を使い挙動を揃える。
                  鍵・録画・テロップの3アイコンは、右隣のプレビュー枠
                  (140px)の高さの中で縦中央揃え(2026-10報告: 録画アイコンを
                  基準に中央に来るよう修正)にし、アイコン間の余白・大きさは
                  ヘッダーのマイク/画面共有アイコンと揃える(gap-2 sm:gap-3、
                  h-8 w-8)。 */}
              {selfConferenceZone && (
                <div className="flex h-[140px] shrink-0 flex-col items-center justify-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => handleLockIconClick(selfConferenceZone.id)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                    aria-label={
                      selfConferenceZoneLocker
                        ? t("recording.lockAria")
                        : t("recording.unlockAria")
                    }
                    title={
                      selfConferenceZoneLocker
                        ? t("recording.lockAria")
                        : t("recording.unlockAria")
                    }
                  >
                    {selfConferenceZoneLocker ? "🔒" : "🔓"}
                  </button>
                  {/* 画面録画ボタン(2026-10追加、旧・文字起こしボタンを
                      変更)。鍵アイコンの真下に配置し、会議室内でのみ
                      表示する。録画中は自分以外のボタンをdisabledにする
                      (会議室の鍵と同じ、開始した本人以外は操作不可の考え方)。 */}
                  <RecordButton
                    recording={recordingOwnerId !== null || isStoppingRecording}
                    onClick={handleRecordButtonClick}
                    disabled={
                      !recordingEnabled ||
                      !isScreenRecordingSupported() ||
                      isStoppingRecording ||
                      isPreparingRecording ||
                      (recordingOwnerId !== null &&
                        recordingOwnerId !== selfId.current)
                    }
                    disabledReason={
                      !recordingEnabled
                        ? t("recording.planNotEligible")
                        : !isScreenRecordingSupported()
                        ? t("recording.browserUnsupported")
                        : isStoppingRecording
                          ? t("recording.stoppingInProgress")
                          : isPreparingRecording
                            ? t("recording.preparing")
                            : recordingOwnerName
                              ? t("recording.ownerRecording", {
                                  name: recordingOwnerName,
                                })
                              : undefined
                    }
                    warning={sherpaStatus === "error"}
                    warningReason={
                      sherpaStatus === "error"
                        ? t("recording.transcriptionLoadFailed")
                        : undefined
                    }
                  />
                  {/* 文字起こしテロップの表示/非表示切り替え(2026-10追加)。
                      録画ボタンの真下に配置する。会議室に入った最初はOFF。
                      デザイン・ホバー挙動はMicButton等に統一(2026-10)。 */}
                  <TelopButton
                    enabled={showCaptionTelop}
                    onClick={() => setShowCaptionTelop((v) => !v)}
                  />
                </div>
              )}
              {/* 画面共有中の人のプレビュー(自分・他人問わず、常に一番左。
                  2026-09報告により順序変更。排他制御により会議室内では
                  常に0〜1人)。小さいプレビューをクリックすると全画面
                  表示へ進む。 */}
              {screenSharing && screenStreamRef.current && (
                <div className="relative shrink-0">
                  {screenPreviewImages[selfId.current] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={screenPreviewImages[selfId.current]}
                      alt={t("screenShare.yourPreviewAlt")}
                      className="h-[140px] w-[210px] rounded-md border border-emerald-400 bg-black object-contain"
                    />
                  ) : (
                    <div className="flex h-[140px] w-[210px] items-center justify-center rounded-md border border-emerald-400 bg-black text-[10px] text-slate-300">
                      {t("screenShare.sharing")}
                    </div>
                  )}
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                    {t("screenShare.yourScreen")}
                  </span>
                  <button
                    onClick={stopScreenShare}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] text-white shadow hover:bg-red-500"
                    aria-label={t("screenShare.stopAria")}
                  >
                    ✕
                  </button>
                </div>
              )}
              {visibleScreenShares.map((p) => (
                <button
                  key={`screen-${p.id}`}
                  onClick={() => {
                    setSelectedScreenSharerId(p.id);
                    setFullscreenZoom(1);
                    setExpandedMedia({ peerId: p.id, kind: "screen" });
                  }}
                  className="relative shrink-0"
                  aria-label={t("screenShare.fullscreenAria", { name: p.name })}
                >
                  {screenPreviewImages[p.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={screenPreviewImages[p.id]}
                      alt={t("screenShare.peerPreviewAlt", { name: p.name })}
                      className="h-[140px] w-[210px] rounded-md border border-slate-500 bg-black object-contain"
                    />
                  ) : (
                    <div className="flex h-[140px] w-[210px] items-center justify-center rounded-md border border-slate-500 bg-black text-[10px] text-slate-300">
                      {t("screenShare.joining")}
                    </div>
                  )}
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                    {t("screenShare.peerScreen", { name: p.name })}
                  </span>
                </button>
              ))}

              {/* 自分のビデオ通話プレビュー(2番目に表示。常時表示、OFF中は
                  黒背景+名前)。 */}
              <div className="relative shrink-0">
                <VideoTile
                  name={t("videoCall.you")}
                  stream={inCall ? cameraStreamRef.current : null}
                  widthPx={210}
                  heightPx={140}
                  isSelf
                  micOn={micEnabled}
                  transcriptionStatus={selfTranscriptionStatus}
                  transcriptionPercent={sherpaLoadPercent}
                />
                {inCall && (
                  <button
                    onClick={stopVideoCall}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] text-white shadow hover:bg-red-500"
                    aria-label={t("videoCall.endAria")}
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* 同じ会議室にいる、自分以外の相手のビデオ通話プレビュー
                  (常時表示。OFF中は黒背景+名前)。 */}
              {otherPlayers.map((p) => (
                <VideoTile
                  key={`call-${p.id}`}
                  name={p.name}
                  stream={p.inCall ? (remoteCallStreams[p.id] ?? null) : null}
                  widthPx={210}
                  heightPx={140}
                  micOn={p.micOn === true}
                  transcriptionStatus={p.transcriptionStatus}
                />
              ))}
            </div>
          )}

          {/* リアルタイム字幕(テロップ)表示(2026-10再追加)。常時表示
              プレビュー行(上記)にも、「会議モード」モーダルと同じく
              直近5件だけ表示する。鍵アイコン・録画ボタンがプレビュー行の
              左端にあるため、重ならないよう右側に配置する。 */}
          {!meetingViewOpen &&
            selfInMeetingRoom &&
            showCaptionTelop &&
            captionLines.length > 0 && (
            <div className="pointer-events-none absolute right-3 top-3 z-20 flex w-[300px] flex-col gap-1 rounded-lg bg-black/60 p-2 text-xs text-white">
              {captionLines.slice(-5).map((line) => (
                <p key={line.id} className="leading-snug">
                  <span className="text-emerald-400">{line.senderName}:</span>{" "}
                  {line.text}
                </p>
              ))}
            </div>
          )}

          {/* 常時表示プレビュー行(会議室の外。2026-09報告により、この
              機能追加より前の挙動に戻した:実際にビデオ通話/画面共有を
              している人がいる時だけ表示し、サイズも160×120のまま
              (プレースホルダーは表示しない)。2026-09報告(スマホ):
              flex-wrapのまま3人以上並ぶと2段目ができ、地図が隠れる範囲が
              広がってしまっていたため、折り返さず横スクロールの1行に
              固定した(shrink-0で各プレビューが押し縮められないように
              する)。 */}
          {!meetingViewOpen &&
            !selfInMeetingRoom &&
            (screenSharing ||
              inCall ||
              visibleScreenShares.length > 0 ||
              activeOtherVideoCalls.length > 0) && (
              <div className="absolute left-0 right-0 top-0 z-20 flex flex-nowrap gap-2 overflow-x-auto bg-slate-900/80 px-3 py-2">
                {screenSharing && screenStreamRef.current && (
                  <div className="relative shrink-0">
                    {screenPreviewImages[selfId.current] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={screenPreviewImages[selfId.current]}
                        alt={t("screenShare.yourPreviewAlt")}
                        className="h-20 w-32 rounded-md border border-emerald-400 bg-black object-contain"
                      />
                    ) : (
                      <div className="flex h-20 w-32 items-center justify-center rounded-md border border-emerald-400 bg-black text-[10px] text-slate-300">
                        {t("screenShare.sharing")}
                      </div>
                    )}
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                      {t("screenShare.yourScreen")}
                    </span>
                    <button
                      onClick={stopScreenShare}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] text-white shadow hover:bg-red-500"
                      aria-label={t("screenShare.stopAria")}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* 画面共有は同時に何人でも共有できるが、視聴は1人だけ選ぶ方式
                    (会議室の外では排他制御を行わないため、以前と同じ)。
                    小さいプレビューは常に共有開始時点の静止画(ライブ映像には
                    しない)、1回のクリックで購読開始と同時に全画面表示へ進む。 */}
                {visibleScreenShares.map((p) => (
                  <button
                    key={`screen-${p.id}`}
                    onClick={() => {
                      setSelectedScreenSharerId(p.id);
                      setFullscreenZoom(1);
                      setExpandedMedia({ peerId: p.id, kind: "screen" });
                    }}
                    className="relative shrink-0"
                    aria-label={t("screenShare.fullscreenAria", { name: p.name })}
                  >
                    {screenPreviewImages[p.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={screenPreviewImages[p.id]}
                        alt={t("screenShare.peerPreviewAlt", { name: p.name })}
                        className="h-20 w-32 rounded-md border border-slate-500 bg-black object-contain"
                      />
                    ) : (
                      <div className="flex h-20 w-32 items-center justify-center rounded-md border border-slate-500 bg-black text-[10px] text-slate-300">
                        {t("screenShare.joining")}
                      </div>
                    )}
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                      {t("screenShare.peerScreen", { name: p.name })}
                    </span>
                  </button>
                ))}

                {/* 画面共有のプレビュー(自分・相手とも)を左側にまとめ、カメラの
                    プレビューはその後ろ(右側)に並べる(2026-09報告)。 */}
                {inCall && cameraStreamRef.current && (
                  <div className="relative shrink-0">
                    <RemoteVideo
                      stream={cameraStreamRef.current}
                      className="h-20 w-32 rounded-md border border-emerald-400 bg-black object-cover"
                    />
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                      {t("videoCall.yourCamera")}
                    </span>
                    <button
                      onClick={stopVideoCall}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] text-white shadow hover:bg-red-500"
                      aria-label={t("videoCall.endAria")}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* ビデオ通話のプレビューは全画面表示を廃止(通信量削減のため。
                    全画面にするとLiveKitのadaptiveStreamが高解像度を要求してしまう)。 */}
                {activeOtherVideoCalls.map((p) => (
                  <div key={`call-${p.id}`} className="relative shrink-0">
                    <RemoteVideo
                      stream={remoteCallStreams[p.id]}
                      className="h-20 w-32 rounded-md border border-slate-500 bg-black object-cover"
                    />
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                      {p.name}
                    </span>
                  </div>
                ))}
              </div>
            )}

          {/* 「会議画面」モーダル(2026-09追加)。表示対象は同じ会議室に
              いる相手(otherPlayers、既存の近接判定eligiblePeerIdsのまま)
              のみで、会議室の外の人はグリッドに含まれない。自分の
              ブラウザだけのローカル表示切り替えで、他の参加者の画面には
              影響しない。containerRef(サイドバーと同じ行の残り幅いっぱい・
              同じ高さ)全体を覆うabsoluteオーバーレイにすることで、
              「サイドバーと同じ高さ・サイドバーの右側いっぱいの幅」という
              要件を自然に満たす。 */}
          {meetingViewOpen && (
            <div className="absolute inset-0 z-30 flex flex-col bg-slate-900">
              <button
                onClick={() => {
                  setMeetingViewOpen(false);
                  setScreenAreaZoom(1);
                }}
                className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-lg text-white hover:bg-black/80"
                aria-label={t("recording.closeMeetingViewAria")}
              >
                ✕
              </button>
              {/* 文字起こしモデルの準備状況表示(2026-10追加)。会議室では
                  録画・文字起こしをいつ使うか分からないため、ダウンロード
                  中・初期化中である間だけ、画面を邪魔しない右下に小さく
                  表示する。完了(ready)・未着手(idle)・失敗(error、録画
                  ボタンの警告バッジ側で表示済み)の間は表示しない。 */}
              {(sherpaStatus === "downloading" ||
                sherpaStatus === "initializing") && (
                <div className="absolute bottom-3 right-3 z-10 rounded-md bg-black/70 px-3 py-1.5 text-xs text-white">
                  {t("recording.modelPreparing", {
                    percent: String(sherpaLoadPercent),
                  })}
                </div>
              )}
              {/* リアルタイム字幕(テロップ)表示(2026-10再追加)。直近5件
                  だけを古い順→新しい順に表示する(6件目が来たら一番上=
                  一番古いものが自然に表示から外れる、captionLines自体は
                  録画終了時の保存用に全件保持したままなのでslice(-5)は
                  表示用のみ)。2026-10報告: 左上(閉じるボタンの対の位置)
                  だと画面共有中の鍵アイコン・録画ボタン(同じく左上に
                  表示される)と重なって使いづらかったため、右側(閉じる
                  ボタンの真下)に変更する。 */}
              {showCaptionTelop && captionLines.length > 0 && (
                <div className="pointer-events-none absolute right-3 top-14 z-10 flex w-[300px] flex-col gap-1 rounded-lg bg-black/60 p-2 text-xs text-white">
                  {captionLines.slice(-5).map((line) => (
                    <p key={line.id} className="leading-snug">
                      <span className="text-emerald-400">
                        {line.senderName}:
                      </span>{" "}
                      {line.text}
                    </p>
                  ))}
                </div>
              )}
              {activeSharerId ? (
                // 画面共有中は上段に映像を1列(210×140、ビデオと同じ
                // サイズ)、下段いっぱいに画面共有を展開する。
                <div className="flex h-full min-h-0 flex-col pt-3">
                  <div className="flex shrink-0 gap-2 overflow-x-auto px-3 pb-2">
                    {/* 会議室(conference)の施錠アイコン(2026-09追加)。
                        地図上のものと全く同じhandleLockIconClick/判定を
                        使い、挙動を揃える(施錠した人のみ解錠できる)。
                        会議室に今いる人にだけ表示する。会議室入室時の
                        常時表示プレビュー行と同じく、一番左のプレビュー
                        枠の左側に置く(2026-09報告により、専用の行に
                        分けていたのをやめて位置を揃えた)。
                        鍵・録画・テロップの3アイコンは、右隣のプレビュー
                        枠(140px)の高さの中で縦中央揃えにし、アイコン間の
                        余白・大きさはヘッダーのマイク/画面共有アイコンと
                        揃える(2026-10報告)。 */}
                    {selfConferenceZone && (
                      <div className="flex h-[140px] shrink-0 flex-col items-center justify-center gap-2 sm:gap-3">
                        <button
                          type="button"
                          onClick={() => handleLockIconClick(selfConferenceZone.id)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                          aria-label={
                            selfConferenceZoneLocker
                              ? t("recording.lockAria")
                              : t("recording.unlockAria")
                          }
                          title={
                            selfConferenceZoneLocker
                              ? t("recording.lockAria")
                              : t("recording.unlockAria")
                          }
                        >
                          {selfConferenceZoneLocker ? "🔒" : "🔓"}
                        </button>
                        {/* 画面録画ボタン(2026-10追加)。「会議モード」
                            モーダルを開いていても録画ボタンが消えないよう、
                            常時表示プレビュー行と同じボタンをここにも
                            設置する(2026-10報告)。 */}
                        <RecordButton
                          recording={
                            recordingOwnerId !== null || isStoppingRecording
                          }
                          onClick={handleRecordButtonClick}
                          disabled={
                            !recordingEnabled ||
                            !isScreenRecordingSupported() ||
                            isStoppingRecording ||
                            isPreparingRecording ||
                            (recordingOwnerId !== null &&
                              recordingOwnerId !== selfId.current)
                          }
                          disabledReason={
                            !recordingEnabled
                              ? t("recording.planNotEligible")
                              : !isScreenRecordingSupported()
                              ? t("recording.browserUnsupported")
                              : isStoppingRecording
                                ? t("recording.stoppingInProgress")
                                : isPreparingRecording
                                  ? t("recording.preparing")
                                  : recordingOwnerName
                                    ? t("recording.ownerRecording", {
                                        name: recordingOwnerName,
                                      })
                                    : undefined
                          }
                          warning={sherpaStatus === "error"}
                          warningReason={
                            sherpaStatus === "error"
                              ? t("recording.transcriptionLoadFailed")
                              : undefined
                          }
                        />
                        {/* 文字起こしテロップの表示/非表示切り替え(2026-10
                            追加)。録画ボタンの真下に配置する。会議室に
                            入った最初はOFF。デザイン・ホバー挙動は
                            MicButton等に統一(2026-10)。 */}
                        <TelopButton
                          enabled={showCaptionTelop}
                          onClick={() => setShowCaptionTelop((v) => !v)}
                        />
                      </div>
                    )}
                    <VideoTile
                      name={t("videoCall.you")}
                      stream={inCall ? cameraStreamRef.current : null}
                      widthPx={210}
                      heightPx={140}
                      isSelf
                      micOn={micEnabled}
                      transcriptionStatus={selfTranscriptionStatus}
                      transcriptionPercent={sherpaLoadPercent}
                    />
                    {otherPlayers.map((p) => (
                      <VideoTile
                        key={`meeting-call-${p.id}`}
                        name={p.name}
                        stream={p.inCall ? (remoteCallStreams[p.id] ?? null) : null}
                        widthPx={210}
                        heightPx={140}
                        micOn={p.micOn === true}
                        transcriptionStatus={p.transcriptionStatus}
                      />
                    ))}
                  </div>
                  <div className="min-h-0 flex-1 px-3 pb-3">
                    <div className="relative h-full w-full rounded-md bg-black">
                      <span className="absolute left-2 top-2 z-10 rounded bg-black/70 px-2 py-1 text-xs text-white">
                        {t("screenShare.activeSharerBanner", {
                          name: activeSharerName,
                        })}
                      </span>
                      <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
                        <button
                          onClick={() =>
                            setScreenAreaZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                          aria-label={t("screenShare.shrinkAria")}
                        >
                          −
                        </button>
                        <button
                          onClick={() =>
                            setScreenAreaZoom((z) => Math.min(2.5, Math.round((z + 0.1) * 10) / 10))
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                          aria-label={t("screenShare.expandAria")}
                        >
                          ＋
                        </button>
                        <button
                          onClick={() => {
                            setFullscreenZoom(1);
                            setExpandedMedia({
                              peerId: activeSharerId,
                              kind: "screen",
                              fromMeetingView: true,
                            });
                          }}
                          className="rounded-full bg-black/60 px-2.5 py-1 text-xs text-white hover:bg-black/80"
                          aria-label={t("screenShare.fullscreenButtonAria")}
                        >
                          {t("screenShare.fullscreenButtonLabel")}
                        </button>
                      </div>
                      {/* 拡大時にはみ出した部分もスクロールして見られるように、
                          transform: scale ではなく実際のレイアウトサイズ
                          (width/height の%)を変えることで、はみ出し分を
                          overflow-autoの本物のスクロール領域にする。
                          2026-09報告: 親側をflex items-center/justify-center
                          で中央寄せすると、はみ出した領域のうち開始側
                          (上・左)だけがスクロールで届かなくなる既知の
                          挙動があったため、親の中央寄せはやめて子側の
                          margin: autoで中央寄せする(はみ出していない時は
                          今まで通り中央に表示され、はみ出した時は上下左右
                          どちらにもスクロールできる)。 */}
                      <div className="absolute inset-0 flex overflow-auto">
                        <div
                          className="m-auto flex shrink-0 items-center justify-center"
                          style={{
                            width: `${screenAreaZoom * 100}%`,
                            height: `${screenAreaZoom * 100}%`,
                          }}
                        >
                          {activeSharerStream ? (
                            <RemoteVideo
                              stream={activeSharerStream}
                              className="h-full w-full object-contain"
                            />
                          ) : activeSharerPreviewImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={activeSharerPreviewImage}
                              alt={t("screenShare.peerPreviewAlt", {
                                name: activeSharerName,
                              })}
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-sm text-slate-300">
                              {t("screenShare.sharing")}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                // 画面共有が無い間は、人数に応じた均等グリッド。4:3の
                // アスペクト比を保ったまま、モーダルの枠にちょうど収まる
                // ようタイルサイズを実測に基づいて算出する(上のコメント
                // 参照)。
                <div className="flex flex-1 items-start gap-2 overflow-auto p-4">
                  {/* 会議室(conference)の施錠アイコン。会議室入室時の常時
                      表示プレビュー行と同じく、一番左のプレビュー枠の
                      左側に置く。鍵・録画・テロップの3アイコンは、右隣の
                      プレビュー枠(meetingTileHeight)の高さの中で縦中央
                      揃えにし、アイコン間の余白・大きさはヘッダーの
                      マイク/画面共有アイコンと揃える(2026-10報告)。 */}
                  {selfConferenceZone && (
                    <div
                      className="flex shrink-0 flex-col items-center justify-center gap-2 sm:gap-3"
                      style={{ height: meetingTileHeight }}
                    >
                      <button
                        type="button"
                        onClick={() => handleLockIconClick(selfConferenceZone.id)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                        aria-label={
                          selfConferenceZoneLocker
                            ? t("recording.lockAria")
                            : t("recording.unlockAria")
                        }
                        title={
                          selfConferenceZoneLocker
                            ? t("recording.lockAria")
                            : t("recording.unlockAria")
                        }
                      >
                        {selfConferenceZoneLocker ? "🔒" : "🔓"}
                      </button>
                      {/* 画面録画ボタン(2026-10追加)。「会議モード」の
                          グリッド表示でも録画ボタンが消えないように設置
                          する(2026-10報告)。 */}
                      <RecordButton
                        recording={
                          recordingOwnerId !== null || isStoppingRecording
                        }
                        onClick={handleRecordButtonClick}
                        disabled={
                          !recordingEnabled ||
                          !isScreenRecordingSupported() ||
                          isStoppingRecording ||
                          isPreparingRecording ||
                          (recordingOwnerId !== null &&
                            recordingOwnerId !== selfId.current)
                        }
                        disabledReason={
                          !recordingEnabled
                            ? t("recording.planNotEligible")
                            : !isScreenRecordingSupported()
                            ? t("recording.browserUnsupported")
                            : isStoppingRecording
                              ? t("recording.stoppingInProgress")
                              : isPreparingRecording
                                ? t("recording.preparing")
                                : recordingOwnerName
                                  ? t("recording.ownerRecording", {
                                      name: recordingOwnerName,
                                    })
                                  : undefined
                        }
                        warning={sherpaStatus === "error"}
                        warningReason={
                          sherpaStatus === "error"
                            ? t("recording.transcriptionLoadFailed")
                            : undefined
                        }
                      />
                      {/* 文字起こしテロップの表示/非表示切り替え(2026-10
                          追加)。録画ボタンの真下に配置する。会議室に
                          入った最初はOFF。デザイン・ホバー挙動は
                          MicButton等に統一(2026-10)。 */}
                      <TelopButton
                        enabled={showCaptionTelop}
                        onClick={() => setShowCaptionTelop((v) => !v)}
                      />
                    </div>
                  )}
                  <div
                    ref={meetingGridCallbackRef}
                    className="flex h-full flex-1 items-center justify-center"
                  >
                    <div
                      className="grid gap-3"
                      style={{
                        gridTemplateColumns: `repeat(${meetingGridCols}, ${meetingTileWidth}px)`,
                      }}
                    >
                      <VideoTile
                        name={t("videoCall.you")}
                        stream={inCall ? cameraStreamRef.current : null}
                        widthPx={meetingTileWidth}
                        heightPx={meetingTileHeight}
                        isSelf
                        micOn={micEnabled}
                        transcriptionStatus={selfTranscriptionStatus}
                        transcriptionPercent={sherpaLoadPercent}
                      />
                      {otherPlayers.map((p) => (
                        <VideoTile
                          key={`meeting-grid-${p.id}`}
                          name={p.name}
                          stream={p.inCall ? (remoteCallStreams[p.id] ?? null) : null}
                          widthPx={meetingTileWidth}
                          heightPx={meetingTileHeight}
                          micOn={p.micOn === true}
                          transcriptionStatus={p.transcriptionStatus}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div
            ref={worldRef}
            className="absolute left-0 top-0"
            onDoubleClick={handleWorldDoubleClick}
            style={{
              width: mapSize.width,
              height: mapSize.height,
              transformOrigin: "0 0",
              transform: `scale(${mapScale}) translate(${-cameraX}px, ${-cameraY}px)`,
              backgroundImage: `url('${backgroundImageUrl}')`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat",
              backgroundColor: "#334155",
            }}
          >
            {/* ロゴ区画(2026-11追加)。マップの絵のすぐ後、ミーティングエリアより
                前に描画し、アバター(z-10、Avatar.tsx)より奥にする(z-indexは
                付けない=既定のz-autoのまま。机などのオブジェクト(z-20)や
                アバターの重なり順はここでは変えない)。表示するロゴ
                (effectiveLogoImageUrl)が無い間は何も描画しない(区画も
                枠も見えない)。②-2(2026-11追加)で、standard・proかつ
                ルームのロゴが設定されていればそちらを優先し、それ以外は
                テンプレート標準のロゴ(defaultLogoImageUrl)にする。
                当たり判定(obstacles)には混ぜず、pointer-events-noneで
                クリック・ドラッグの邪魔もしない。 */}
            {effectiveLogoImageUrl &&
              logoZones.map((zone) => (
                <div
                  key={zone.id}
                  className="pointer-events-none absolute overflow-hidden"
                  style={{
                    left: zone.x,
                    top: zone.y,
                    width: zone.width,
                    height: zone.height,
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={effectiveLogoImageUrl}
                    alt=""
                    className="h-full w-full object-contain"
                  />
                </div>
              ))}

            {/* ミーティングエリア(複数設置可能)。配置はマスターがテンプレート側で編集する
                (ルーム内での編集は廃止)。「会議室」(kind: "conference")は機能は
                同じ(同エリア内での自動音声接続)。
                2026-09-29: 常時表示だと部屋の見た目が枠・色・ラベルで
                煩雑になるという指摘を受け、自分がそのエリアに入っている
                間だけ枠・背景・ラベルを表示し、外にいる間は完全に非表示
                (何も描画しない)にした。この判定はselfPlayerというローカルの
                React stateだけを見ており、他の参加者のplayers情報とは
                やり取りしないため、この表示・非表示は自分の画面にしか
                反映されない(相手の画面での見え方には影響しない)。 */}
            {meetingZones.map((zone) => {
              const isSelfInside = selfPlayer?.meetingZoneId === zone.id;
              if (!isSelfInside) return null;
              return zone.kind === "conference" ? (
                (() => {
                  const locker = getConferenceZoneLocker(zone.id, players);
                  return (
                    <div
                      key={zone.id}
                      // 2026-12-09: 背景色はいったん完全に透明にした(枠の色だけで
                      // 施錠中=赤・未施錠=緑を表す)。戻すときの元の値は
                      // 施錠中 bg-pink-200/15、未施錠 bg-lime-200/10
                      className={`pointer-events-none absolute z-30 border-2 bg-transparent ${
                        locker ? "border-red-300" : "border-green-300"
                      }`}
                      style={{
                        left: zone.x,
                        top: zone.y,
                        width: zone.width,
                        height: zone.height,
                      }}
                    >
                    </div>
                  );
                })()
              ) : (
                <div
                  key={zone.id}
                  // 2026-12-09: 作業エリアの背景色もいったん完全に透明にした
                  // (枠の色〈sky〉だけで表す)。戻すときの元の値は bg-sky-500/10
                  className={`pointer-events-none absolute z-30 border-2 ${
                    zone.kind === "announcement"
                      ? "border-amber-400 bg-amber-500/20"
                      : zone.kind === "work"
                        ? "border-sky-400 bg-transparent"
                        : "border-slate-500 bg-slate-600/5"
                  }`}
                  style={{
                    left: zone.x,
                    top: zone.y,
                    width: zone.width,
                    height: zone.height,
                  }}
                >
                  {/* 2026-12-09: ラベルはエリアの外、枠の左上の上側に出す
                      (枠の左端にそろえる。border-2 の分だけ左と下にずらす) */}
                  <span
                    className={`absolute -left-[2px] bottom-full mb-[4px] whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] ${
                      zone.kind === "announcement"
                        ? "text-amber-200"
                        : zone.kind === "work"
                          ? "text-sky-200"
                          : "text-slate-300"
                    } bg-slate-900/80`}
                  >
                    {zone.kind === "announcement" ? "📢 " : ""}
                    {zone.kind === "work" ? "🔇 " : ""}
                    {zone.label}
                  </span>
                </div>
              );
            })}

            {/* 障害物(机・観葉植物・棚など)。見た目には出さず、当たり判定だけの
                透明な壁として機能する。配置はマスターがテンプレート側で編集する。 */}
            {obstacles.map((o) => (
              <div
                key={o.id}
                className="absolute border-none bg-transparent"
                style={{
                  left: o.x,
                  top: o.y,
                  width: o.width,
                  height: o.height,
                }}
              />
            ))}

            {/* 装飾オブジェクト(2026-09追加)。壁と違い実際に画像として表示
                され、当たり判定は持たない(obstaclesRefには含めないため
                アバターは自由に通り抜けられる)。重なり順は背景 < アバター
                (z-10、Avatar.tsx) < オブジェクト(z-20) < 会議室/ミーティング
                エリアの枠(z-30、上記)に明示的なz-indexで固定する(マスターの
                配置操作はテンプレート編集画面側のみで、この空間内では表示のみ)。 */}
            {placedObjects.map((o) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={o.id}
                src={o.imageUrl}
                alt=""
                draggable={false}
                className="pointer-events-none absolute z-20 select-none object-contain"
                style={{
                  left: o.x,
                  top: o.y,
                  width: o.width,
                  height: o.height,
                  transform: `rotate(${o.rotation ?? 0}deg)`,
                  transformOrigin: "50% 50%",
                }}
              />
            ))}

            {/* ワープポイント。半透明の色付き円で見えるようにする
                (テンプレート編集画面と同系色)。 */}
            {warpPoints.map((w) => (
              <div key={w.id}>
                {w.label && (
                  <div
                    className="pointer-events-none absolute flex justify-center"
                    style={{
                      left: w.x - WARP_POINT_RADIUS,
                      top: w.y - WARP_POINT_RADIUS,
                      width: WARP_POINT_RADIUS * 2,
                      transform: "translateY(-100%)",
                    }}
                  >
                    <span className="whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
                      {w.label}
                    </span>
                  </div>
                )}
                <div
                  className={`pointer-events-none absolute rounded-full border-2 ${warpChannelClasses(w.channel)}`}
                  style={{
                    left: w.x - WARP_POINT_RADIUS,
                    top: w.y - WARP_POINT_RADIUS,
                    width: WARP_POINT_RADIUS * 2,
                    height: WARP_POINT_RADIUS * 2,
                  }}
                />
              </div>
            ))}

            {/* 自分の音声が届く範囲の目安(マイクONまたはビデオ通話ON時に表示。
                ただし会議室・ミーティングエリア・全体アナウンスエリア内は
                エリア全体が音声の届く範囲のため非表示にする。
                位置は毎フレームDOM操作で更新) */}
            <div
              ref={proximityCircleRef}
              className={`pointer-events-none absolute left-0 top-0 rounded-full border-2 border-emerald-400/40 ${
                (micEnabled || inCall) && !selfInAreaWideVoiceZone
                  ? ""
                  : "hidden"
              }`}
              style={{
                width: PROXIMITY_RADIUS * 2,
                height: PROXIMITY_RADIUS * 2,
              }}
            />

            {playerList.map((p) => (
              <Avatar
                key={p.id}
                player={p}
                isSelf={p.id === selfId.current}
                sizePx={avatarSizePx}
                noticeText={
                  p.id === selfId.current && lockedZoneNotice
                    ? t("room.lockedZoneNotice")
                    : undefined
                }
                ref={getAvatarRefCallback(p.id)}
              />
            ))}
          </div>

          {/* 全体表示(2026-12追加)。地図が別の画面(会議モード・全画面の
              画面共有/ビデオ通話)で隠れている間や、スマホの参加者一覧
              ドロワーを開いている間は出さない。パソコンは右下、スマホは
              十字キー(右下固定)とぶつからないよう右上に置く。 */}
          {!meetingViewOpen && !expandedMedia && !showParticipants && (
            <div className="absolute z-40 right-3 top-3 sm:bottom-4 sm:right-4 sm:top-auto">
              {isFullMapView ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      zoomFullMapAt(
                        1 / 1.25,
                        viewportRef.current.width / 2,
                        viewportRef.current.height / 2,
                      )
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                    aria-label={t("room.fullMapZoomOutAria")}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      zoomFullMapAt(
                        1.25,
                        viewportRef.current.width / 2,
                        viewportRef.current.height / 2,
                      )
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white hover:bg-black/80"
                    aria-label={t("room.fullMapZoomInAria")}
                  >
                    ＋
                  </button>
                  <button
                    type="button"
                    onClick={handleExitFullMapView}
                    className="flex h-8 items-center justify-center rounded-full bg-black/60 px-3 text-xs font-semibold text-white hover:bg-black/80"
                  >
                    {t("room.exitFullMapView")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleEnterFullMapView}
                  className="flex h-8 items-center justify-center rounded-full bg-black/60 px-3 text-xs font-semibold text-white hover:bg-black/80"
                >
                  {t("room.fullMapView")}
                </button>
              )}
            </div>
          )}
        </div>

        {/* スマホ表示時の背景オーバーレイ(タップで閉じる) */}
        {showParticipants && (
          <div
            className="fixed inset-0 z-30 bg-black/50 sm:hidden"
            onClick={() => setShowParticipants(false)}
          />
        )}

        {/* サイドバー:オンラインリスト+DM(スマホはドロワー表示・画面幅
            100%。PC版は右端のハンドルでドラッグリサイズ可能、幅は
            --sidebar-width(px)で制御し、リロードすると既定幅に戻る)。 */}
        <div
          // 段階E-5-1b見直し(2026-11-25)。ブラウザ標準のスクロールバー・
          // フォーム部品(入力欄・チェックボックス・選択欄など)が、暗い
          // 背景の上で白く浮いて見える指摘への対応。[color-scheme:dark]は
          // この要素とその中身全体に継承されるCSSプロパティのため、設定
          // タブ内の個別のスクロール領域を1つずつ探して付ける必要はない。
          className={`${
            showParticipants ? "flex" : "hidden"
          } fixed inset-y-0 left-0 z-40 w-full flex-col border-r border-slate-700 bg-slate-900 text-white [color-scheme:dark] sm:static sm:z-auto sm:order-1 sm:flex sm:w-[var(--sidebar-width)] sm:shrink-0`}
          style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
        >
          {/* サイドバー本体:ヘッダー+タブ(参加者/チャット/設定)+
              選択中タブの中身。中身はタブごとに排他的に描画するため、
              表示中のタブがflex-1で残り高さを使い切る。 */}
          <div className="flex min-h-0 flex-1 flex-col pl-4 pr-1 pb-3 sm:pt-2">
            {/* ヘッダー:アイコン(左上)+閉じるボタン(右上)。スマホの
                ドロワー表示専用(PC版は常設サイドバーなので、上部の
                メインヘッダーのロゴと重複するため非表示にする)。
                高さ(h-16)・左の余白(px-4)をメインヘッダーと揃えることで、
                ハンバーガーメニューの開閉時にロゴの位置がずれて見えない
                ようにする(PC版はこの行自体が非表示になる分、親要素側の
                sm:pt-2で元の上余白を維持する)。 */}
            <div className="mb-4 flex h-16 shrink-0 items-center justify-between sm:hidden">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="Globy"
                  className="h-5 w-5 object-contain"
                />
              </div>
              <button
                onClick={() => setShowParticipants(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-2xl text-slate-300 hover:bg-slate-800 hover:text-white sm:hidden"
                aria-label={t("room.closeAria")}
              >
                ✕
              </button>
            </div>

            {/* タブ切替:参加者/チャット/通知/設定。「チャット」「通知」
                タブにはそれぞれの未読件数をバッジ表示する。 */}
            <div className="mb-3 flex shrink-0 gap-1 rounded-lg bg-white/5 p-1 text-xs font-semibold">
              {(
                [
                  {
                    key: "participants" as const,
                    label: t("tabs.participants"),
                    Icon: TabIconPerson,
                    unread: 0,
                  },
                  {
                    key: "chat" as const,
                    label: t("tabs.chat"),
                    Icon: TabIconChat,
                    unread: chatThreadsTotalUnreadCount,
                  },
                  {
                    key: "notifications" as const,
                    label: t("tabs.notifications"),
                    Icon: TabIconBell,
                    unread: mentionsUnreadCount,
                  },
                  {
                    key: "settings" as const,
                    label: t("tabs.settings"),
                    Icon: TabIconGear,
                    // 別掲の案(2026-11、採用)。お知らせの未読を、チャット・
                    // 通知タブと同じ仕組み(下のtab.unread > 0の分岐)で
                    // 表示する。件数ではなく有無(boolean)しか分からない
                    // ため、未読があれば1を入れて同じ赤い丸を出す。
                    unread: isAccountAdmin && hasUnreadAnnouncements ? 1 : 0,
                  },
                ]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setSidebarTab(tab.key)}
                  title={tab.label}
                  aria-label={tab.label}
                  className={`relative flex flex-1 items-center justify-center rounded-md py-2 transition-colors ${
                    sidebarTab === tab.key
                      ? "bg-emerald-600 text-white"
                      : "text-slate-300 hover:bg-white/10"
                  }`}
                >
                  <tab.Icon className="h-5 w-5" />
                  {tab.unread > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold leading-none text-white">
                      {tab.unread > 99 ? "99+" : tab.unread}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {sidebarTab === "participants" && (
              <>
                <h2 className="mb-2 shrink-0 text-xs font-semibold text-slate-400">
                  {t("room.yourself")}
                </h2>
                {selfPlayer && (
                  <div className="mb-3 flex shrink-0 items-center gap-2 text-sm">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          PRESENCE_STATUS_COLORS[selfPlayer.status ?? "available"],
                      }}
                    />
                    <span className="truncate">{selfPlayer.name}</span>
                  </div>
                )}

                <h2 className="mb-2 shrink-0 text-xs font-semibold text-slate-400">
                  {t("tabs.participants")}
                </h2>
                <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-3">
                  {playerList
                    .filter((p) => p.id !== selfId.current)
                    .map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => {
                            if (!p.userId) return;
                            setSelectedGroupId(null);
                            setSelectedPeerUserId(p.userId);
                            setSidebarTab("chat");
                          }}
                          disabled={!p.userId}
                          className={`flex w-full items-center gap-1.5 rounded px-1 py-1.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            p.userId && selectedPeerUserId === p.userId
                              ? "bg-white/10"
                              : "hover:bg-white/5"
                          }`}
                        >
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor:
                                PRESENCE_STATUS_COLORS[p.status ?? "available"],
                            }}
                          />
                          <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        </button>
                      </li>
                    ))}
                </ul>
              </>
            )}

            {sidebarTab === "chat" && (
              <div
                className={`flex min-h-0 flex-1 flex-col ${
                  dmDragActive || groupDragActive
                    ? "ring-2 ring-inset ring-emerald-400"
                    : ""
                }`}
                onDragOver={(e) => {
                  if (selectedPeerUserId) {
                    e.preventDefault();
                    setDmDragActive(true);
                  } else if (selectedGroupId) {
                    e.preventDefault();
                    setGroupDragActive(true);
                  }
                }}
                onDragLeave={() => {
                  setDmDragActive(false);
                  setGroupDragActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDmDragActive(false);
                  setGroupDragActive(false);
                  const files = Array.from(e.dataTransfer.files ?? []);
                  if (files.length === 0) return;
                  if (selectedPeerUserId) stageDmImages(files);
                  else if (selectedGroupId) stageGroupImages(files);
                }}
              >
                {!selectedPeerUserId && !selectedGroupId ? (
                  <>
                    {chatThreadsLoading ? (
                      <div className="flex flex-1 items-center justify-center px-3 text-center text-[11px] text-slate-500">
                        {t("notifications.loading")}
                      </div>
                    ) : chatThreadsError ? (
                      <div className="flex flex-1 items-center justify-center px-3 text-center text-[11px] text-red-500">
                        {chatThreadsError}
                      </div>
                    ) : chatThreads.length === 0 ? (
                      <div className="flex flex-1 items-center justify-center px-3 text-center text-[11px] text-slate-500">
                        {t("chat.selectParticipantPrompt")}
                      </div>
                    ) : (
                      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-3">
                        {chatThreads.map((thread) => (
                          <li
                            key={`${thread.isGroup ? "group" : "dm"}-${thread.threadId}`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                // スマホでの長押しでメニューを開いた直後は、
                                // 指を離した際のclickでスレッドまで開いて
                                // しまわないようにする。
                                if (groupLongPressFiredRef.current) {
                                  groupLongPressFiredRef.current = false;
                                  return;
                                }
                                if (thread.isGroup) {
                                  setSelectedPeerUserId(null);
                                  setSelectedGroupId(thread.threadId);
                                } else {
                                  setSelectedGroupId(null);
                                  setSelectedPeerUserId(thread.threadId);
                                }
                              }}
                              onContextMenu={(e) => {
                                if (!thread.isGroup) return;
                                e.preventDefault();
                                setGroupContextMenu({
                                  groupId: thread.threadId,
                                  x: e.clientX,
                                  y: e.clientY,
                                });
                              }}
                              onTouchStart={(e) => {
                                if (!thread.isGroup) return;
                                handleGroupTouchStart(e, thread.threadId);
                              }}
                              onTouchMove={handleGroupTouchMove}
                              onTouchEnd={handleGroupTouchEnd}
                              onTouchCancel={handleGroupTouchEnd}
                              className="flex w-full items-center gap-2 rounded px-1 py-2 text-left transition-colors hover:bg-white/5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="min-w-0 truncate text-sm">
                                    {thread.isGroup ? "👥 " : ""}
                                    {thread.threadName}
                                  </span>
                                  <span className="shrink-0 text-[10px] leading-none text-slate-400">
                                    {formatDmListTime(thread.lastMessageAt, locale)}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center justify-between gap-2">
                                  <span className="min-w-0 truncate text-xs text-slate-400">
                                    {thread.lastMessage}
                                  </span>
                                  {thread.unreadCount > 0 && (
                                    <span
                                      className="flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white"
                                      title={t("chat.unreadBadgeTitle")}
                                    >
                                      {thread.unreadCount > 99
                                        ? "99+"
                                        : thread.unreadCount}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCreateGroupSelectedIds(new Set());
                        setShowCreateGroupModal(true);
                      }}
                      className="mt-2 shrink-0 rounded-lg border border-dashed border-slate-600 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5"
                    >
                      {t("chat.createGroupChat")}
                    </button>
                  </>
                ) : null}
                {(() => {
              const peer = selectedPeerUserId
                ? playerList.find((p) => p.userId === selectedPeerUserId)
                : null;
              if (!selectedPeerUserId) {
                return null;
              }
              // 今オンラインでない相手(チャット履歴一覧経由で開いた場合など)
              // は playerList には出てこないため、list_chat_threads側の
              // 最新表示名にフォールバックする。
              const threadSummary = chatThreads.find(
                (t) => !t.isGroup && t.threadId === selectedPeerUserId,
              );
              const thread = dmThreads[selectedPeerUserId] ?? [];
              // 「@」候補ポップアップ用(2026-09追加)。DMは相手が1人だけ
              // なので、上のヘッダー表示と同じ名前解決(オンライン中は
              // playerList由来のpeer.name、そうでなければlist_chat_threads
              // 由来のthreadName)をそのまま候補ラベルにする。
              const dmMentionCandidateLabel =
                peer?.name ?? threadSummary?.threadName ?? null;
              const dmMentionCandidates =
                dmMentionQuery && dmMentionCandidateLabel && selectedPeerUserId
                  ? [
                      { key: selectedPeerUserId, label: dmMentionCandidateLabel },
                    ].filter((c) =>
                      c.label
                        .toLowerCase()
                        .includes(dmMentionQuery.query.toLowerCase()),
                    )
                  : [];
              return (
                <>
                  <div className="flex items-center justify-between border-b border-slate-700 px-3 py-2">
                    <h2 className="truncate text-xs font-semibold text-slate-300">
                      {peer?.name ?? threadSummary?.threadName ?? t("chat.leftUser")}
                    </h2>
                    <button
                      onClick={() => setSelectedPeerUserId(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base text-slate-300 hover:bg-slate-800 hover:text-white"
                      aria-label={t("chat.closeChatAria")}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="relative min-h-0 min-w-0 flex-1">
                    <div
                      ref={dmScrollRef}
                      onScroll={(e) => {
                        if (isDmScrollNearBottom(e.currentTarget)) {
                          setShowDmScrollButton(false);
                        }
                        closeDmCopyUi();
                      }}
                      className="h-full space-y-2 overflow-y-auto px-3 py-2"
                    >
                      {thread.length === 0 && (
                        <p className="mt-4 text-center text-[11px] text-slate-500">
                          {t("chat.noMessagesYet")}
                        </p>
                      )}
                      {thread.map((m) => {
                        const groupedReactions = groupChatReactions(
                          m.reactions,
                          authUserIdRef.current,
                        );
                        return (
                        // 削除済みメッセージはリアルタイム反映・初回読み込み
                        // どちらの経路でもthreadから除外済みのため、ここでは
                        // 通常メッセージのみを描画すればよい。
                        <div
                          key={m.id}
                          className={`flex flex-col ${m.isSelf ? "items-end" : "items-start"}`}
                        >
                          <div
                            className="relative min-w-0 max-w-[85%]"
                            onMouseEnter={() => openDmHover(m.id)}
                            onMouseLeave={() => scheduleDmHoverClose(m.id)}
                          >
                            {dmHoverMessageId === m.id &&
                              (() => {
                                // チャットパネル(スクロール領域)の外に
                                // はみ出さないよう、吹き出し中心を基準に
                                // 画面固定座標でクランプする。CSSの
                                // left-1/2 + -translate-x-1/2だけだと、
                                // PC版はチャットパネル自体がブラウザ幅
                                // より狭いサイドバーのため、画面左端に近い
                                // 短い吹き出しでパネル外(背景の地図側)まで
                                // はみ出してしまっていた。
                                const bubbleEl =
                                  dmBubbleRefs.current[m.id]?.parentElement;
                                const panelEl = dmScrollRef.current;
                                if (!bubbleEl || !panelEl) return null;
                                const bubbleRect =
                                  bubbleEl.getBoundingClientRect();
                                const panelRect =
                                  panelEl.getBoundingClientRect();
                                const BAR_WIDTH = 180;
                                const left = Math.min(
                                  Math.max(
                                    bubbleRect.left +
                                      bubbleRect.width / 2 -
                                      BAR_WIDTH / 2,
                                    panelRect.left + 4,
                                  ),
                                  panelRect.right - BAR_WIDTH - 4,
                                );
                                return (
                                  <div
                                    className="fixed z-30 flex justify-center gap-0.5 rounded-full bg-slate-800 px-1.5 py-1 shadow-lg"
                                    style={{
                                      left,
                                      top: bubbleRect.top,
                                      width: BAR_WIDTH,
                                      transform: "translateY(calc(-100% - 4px))",
                                    }}
                                  >
                                    {REACTION_EMOJIS.map((emoji) => (
                                      <button
                                        key={emoji}
                                        type="button"
                                        onClick={() =>
                                          handleDmReactionSelect(m, emoji)
                                        }
                                        className="flex h-6 w-6 items-center justify-center rounded-full text-sm hover:bg-slate-700"
                                      >
                                        {emoji}
                                      </button>
                                    ))}
                                  </div>
                                );
                              })()}
                        <div
                          onContextMenu={(e) => handleDmContextMenu(e, m)}
                          onTouchStart={(e) => handleDmTouchStart(e, m)}
                          onTouchMove={handleDmTouchMove}
                          onTouchEnd={handleDmTouchEnd}
                          onTouchCancel={handleDmTouchEnd}
                          className={`dm-selectable w-fit max-w-full rounded-lg px-2.5 py-1.5 text-xs transition-shadow ${
                            dmSelectionModeMessageId === m.id
                              ? "dm-select-active"
                              : ""
                          } ${
                            m.isSelf
                              ? "ml-auto bg-emerald-600 text-white"
                              : "bg-slate-700 text-slate-100"
                          } ${
                            highlightedDmMessageId === m.id
                              ? "ring-2 ring-indigo-400"
                              : ""
                          }`}
                        >
                          {/*
                            (編集済み)ラベルはこの<p>の外に置く。
                            「部分コピー」はこの<p>のDOMノード全体を
                            Range.selectNodeContentsで選択するため、
                            <p>の中に入れるとコピー内容に混ざってしまう。
                          */}
                          {/*
                            <p>はテキストが空(画像のみのメッセージ)でも
                            常にマウントする。dmBubbleRefsは右クリック
                            メニューの位置計算(親要素=吹き出し全体のrect)に
                            使われるため、条件付きでアンマウントすると
                            画像のみのメッセージでメニュー位置が取れなくなる。
                          */}
                          {m.imagePath && dmImageLoadFailed[m.id] && (
                            <button
                              type="button"
                              onClick={() => retryDmImageUrl(m.id)}
                              className={`flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-md bg-slate-600/60 text-[9px] text-slate-300 hover:bg-slate-600 ${
                                m.message ? "mb-1" : ""
                              }`}
                            >
                              <span>{t("chat.imageLoadFailed")}</span>
                              <span className="underline">{t("chat.tapToRetry")}</span>
                            </button>
                          )}
                          {m.imagePath && !dmImageLoadFailed[m.id] && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={dmImageUrls[m.id]}
                              alt={t("chat.attachedImageAlt")}
                              loading="lazy"
                              onClick={() => {
                                const url = dmImageUrls[m.id];
                                if (url) openImageLightbox(m.id, url);
                              }}
                              onLoad={() => {
                                setDmImageLoaded((prev) =>
                                  prev[m.id] ? prev : { ...prev, [m.id]: true },
                                );
                              }}
                              onError={() => {
                                // 署名付きURLの取得自体は成功したが、実際の画像
                                // 読み込み(ブラウザ側のGET)が失敗したケース
                                // (期限切れ・ネットワーク不調等)。
                                if (dmImageUrls[m.id]) {
                                  // eslint-disable-next-line no-console
                                  console.error(
                                    "添付画像の読み込みに失敗しました",
                                    m.id,
                                    dmImageUrls[m.id],
                                  );
                                  setDmImageLoadFailed((prev) => ({
                                    ...prev,
                                    [m.id]: true,
                                  }));
                                }
                              }}
                              className={`block max-h-56 max-w-full rounded-md object-contain ${
                                m.message ? "mb-1" : ""
                              } ${
                                dmImageLoaded[m.id]
                                  ? "cursor-pointer"
                                  : "min-h-16 min-w-16 animate-pulse bg-slate-600"
                              }`}
                            />
                          )}
                          <p
                            ref={(el) => {
                              dmBubbleRefs.current[m.id] = el;
                            }}
                            className="inline whitespace-pre-wrap break-words"
                          >
                            {m.message}
                          </p>
                        </div>
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            {m.editedAt && t("chat.editedLabel")}
                            {formatDmMessageTime(m.createdAt, locale)}
                          </p>
                          {groupedReactions.length > 0 && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {groupedReactions.map((g) => (
                                <button
                                  key={g.emoji}
                                  type="button"
                                  onClick={() => {
                                    if (g.mine) {
                                      handleDmReactionSelect(m, g.emoji);
                                    }
                                  }}
                                  className={`rounded-full border px-1.5 py-0.5 text-[11px] leading-none ${
                                    g.mine
                                      ? "cursor-pointer border-emerald-400 bg-emerald-500/20 text-emerald-100"
                                      : "cursor-default border-slate-600 bg-slate-800/70 text-slate-200"
                                  }`}
                                >
                                  {g.emoji}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>
                    {showDmScrollButton && (
                      <button
                        type="button"
                        onClick={() => {
                          const el = dmScrollRef.current;
                          if (el) el.scrollTop = el.scrollHeight;
                          setShowDmScrollButton(false);
                        }}
                        aria-label={t("chat.jumpToLatestAria")}
                        title={t("chat.jumpToLatestAria")}
                        className="absolute bottom-2 left-1/2 flex h-7 w-7 -translate-x-1/2 items-center justify-center rounded-full bg-slate-600 text-white shadow-lg hover:bg-slate-500"
                      >
                        ↓
                      </button>
                    )}
                  </div>
                  {dmError && (
                    <p className="border-t border-slate-700 bg-red-900/80 px-3 py-1.5 text-[11px] text-red-100">
                      {dmError}
                    </p>
                  )}
                  {dmEditingMessageId && (
                    <div className="flex items-center justify-between border-t border-slate-700 bg-slate-800/60 px-3 py-1.5 text-[11px] text-slate-300">
                      <span>{t("chat.editing")}</span>
                      <button
                        type="button"
                        onClick={cancelEditDmMessage}
                        className="text-slate-400 hover:text-white"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  )}
                  {dmPendingImages.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto border-t border-slate-700 bg-slate-800/60 px-3 py-2">
                      {dmPendingImages.map((p) => (
                        <div
                          key={p.id}
                          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-700/70 py-1 pl-1 pr-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setDmLightbox({
                                messageId: null,
                                url: p.previewUrl,
                                loadingFull: false,
                              })
                            }
                            className="shrink-0"
                            aria-label={t("chat.expandImageAria")}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={p.previewUrl}
                              alt=""
                              className="h-8 w-8 rounded object-cover"
                            />
                          </button>
                          <div className="min-w-0 max-w-[110px] text-[10px] text-slate-300">
                            <p className="truncate font-medium">{p.file.name}</p>
                            {p.width && p.height && (
                              <p className="text-slate-500">
                                {p.width}×{p.height}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => cancelDmPendingImage(p.id)}
                            disabled={dmImageUploading}
                            aria-label={t("chat.removeAttachmentAria")}
                            className="shrink-0 text-slate-400 hover:text-white disabled:opacity-30"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {dmUploadProgress && (
                    <div className="border-t border-slate-700 bg-slate-800/60 px-3 py-2">
                      <div className="mb-1 flex items-center justify-between text-[10px] text-slate-300">
                        <span>
                          {computeImageSendOverallPercent(
                            dmUploadProgress.index,
                            dmUploadProgress.total,
                            dmUploadProgress.phase,
                            dmUploadProgress.percent,
                          )}
                          %
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{
                            width: `${computeImageSendOverallPercent(
                              dmUploadProgress.index,
                              dmUploadProgress.total,
                              dmUploadProgress.phase,
                              dmUploadProgress.percent,
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 border-t border-slate-700 p-2">
                    <input
                      ref={dmImageInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        if (files.length > 0) stageDmImages(files);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => dmImageInputRef.current?.click()}
                      disabled={dmImageUploading || dmSending}
                      title={t("chat.attachImageTitle")}
                      aria-label={t("chat.attachImageTitle")}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-600 text-sm font-semibold leading-none text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {dmImageUploading ? "…" : "+"}
                    </button>
                    <div className="relative min-w-0 flex-1">
                      {dmMentionQuery && dmMentionCandidates.length > 0 && (
                        <div className="absolute bottom-full left-0 right-0 z-30 mb-1 max-h-40 overflow-y-auto rounded-lg bg-slate-800 py-1 text-xs text-white shadow-lg">
                          {dmMentionCandidates.map((c) => (
                            <button
                              key={c.key}
                              type="button"
                              // mousedownでフォーカスが入力欄から外れる前に
                              // onClickより先に発火させ、blurでポップアップが
                              // 消える競合を防ぐ(groupMentionCandidatesと同じ)。
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => selectDmMentionCandidate(c.label)}
                              className="block w-full px-3 py-1.5 text-left hover:bg-slate-700"
                            >
                              @{c.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* 色付きオーバーレイ(@メンション部分だけ藍色)。
                          groupInputと全く同じ仕組み(下の実textareaは文字色を
                          透明にし、キャレットのみ見せる)。2026-09追加。 */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-transparent bg-slate-800 px-2.5 py-1.5 text-xs text-white"
                      >
                        {renderTextWithMentions(
                          dmInput,
                          dmMentionCandidateLabel ? [dmMentionCandidateLabel] : [],
                        )}
                      </div>
                      <textarea
                        ref={dmInputRef}
                        value={dmInput}
                        onChange={handleDmInputChange}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return;
                          if (
                            e.key === "Enter" &&
                            dmMentionQuery &&
                            dmMentionCandidates.length > 0
                          ) {
                            e.preventDefault();
                            selectDmMentionCandidate(dmMentionCandidates[0].label);
                            return;
                          }
                          if (e.key === "Escape" && dmMentionQuery) {
                            setDmMentionQuery(null);
                            return;
                          }
                          // shift+Enter・alt+Enterは改行(<textarea>標準の
                          // 挙動のままpreventDefaultしない)。それ以外の
                          // Enterのみ送信/更新として扱う。
                          if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
                            e.preventDefault();
                            if (dmEditingMessageId) {
                              updateDmMessage();
                            } else {
                              sendDmMessage();
                            }
                          }
                        }}
                        onPaste={(e) => {
                          const items = e.clipboardData?.items;
                          if (!items) return;
                          const imageFiles: File[] = [];
                          for (let i = 0; i < items.length; i++) {
                            const item = items[i];
                            if (item.type.startsWith("image/")) {
                              const file = item.getAsFile();
                              if (file) imageFiles.push(file);
                            }
                          }
                          if (imageFiles.length > 0) {
                            e.preventDefault();
                            stageDmImages(imageFiles);
                          }
                        }}
                        maxLength={500}
                        rows={1}
                        placeholder={t("chat.messagePlaceholder")}
                        className="relative w-full resize-none overflow-hidden rounded-lg border border-slate-600 bg-transparent px-2.5 py-1.5 text-xs text-transparent caret-white outline-none placeholder:text-slate-400 focus:border-slate-400"
                      />
                    </div>
                    <button
                      onClick={dmEditingMessageId ? updateDmMessage : sendDmMessage}
                      disabled={
                        dmEditingMessageId
                          ? !dmInput.trim() || dmSending
                          : (!dmInput.trim() && dmPendingImages.length === 0) ||
                            dmSending ||
                            dmImageUploading
                      }
                      className="flex h-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold leading-none text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {dmEditingMessageId
                        ? t("chat.update")
                        : dmImageUploading
                          ? t("chat.sending")
                          : t("chat.send")}
                    </button>
                  </div>
                </>
              );
            })()}
                {(() => {
                  if (!selectedGroupId) return null;
                  const threadSummary = chatThreads.find(
                    (t) => t.isGroup && t.threadId === selectedGroupId,
                  );
                  const thread = groupThreads[selectedGroupId] ?? [];
                  return (
                    <>
                      <div className="flex items-center justify-between border-b border-slate-700 px-3 py-2">
                        <h2 className="truncate text-xs font-semibold text-slate-300">
                          👥 {threadSummary?.threadName ?? t("group.fallbackName")}
                        </h2>
                        <button
                          onClick={() => setSelectedGroupId(null)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base text-slate-300 hover:bg-slate-800 hover:text-white"
                          aria-label={t("chat.closeChatAria")}
                        >
                          ✕
                        </button>
                      </div>
                      <div className="relative min-h-0 min-w-0 flex-1">
                        <div
                          ref={groupScrollRef}
                          className="h-full space-y-2 overflow-y-auto px-3 py-2"
                        >
                          {thread.length === 0 && (
                            <p className="mt-4 text-center text-[11px] text-slate-500">
                              {t("chat.noMessagesYet")}
                            </p>
                          )}
                          {thread.map((m) => {
                            const groupedReactions = m.isSystem
                              ? []
                              : groupChatReactions(
                                  m.reactions,
                                  authUserIdRef.current,
                                );
                            return m.isSystem ? (
                              // 退出通知など。通常の吹き出しとは区別し、
                              // 枠なし・赤文字のみで中央に表示する。
                              <p
                                key={m.id}
                                className="py-1 text-center text-[11px] text-red-400"
                              >
                                {m.message}
                              </p>
                            ) : (
                              <div
                                key={m.id}
                                className={`flex flex-col ${m.isSelf ? "items-end" : "items-start"}`}
                              >
                              {!m.isSelf && (
                                <p className="mb-0.5 text-[10px] font-semibold text-slate-400">
                                  {groupMemberNameById.get(m.senderUserId) ??
                                    m.senderName}
                                </p>
                              )}
                              <div
                                className="relative min-w-0 max-w-[85%]"
                                onMouseEnter={() => openGroupHover(m.id)}
                                onMouseLeave={() =>
                                  scheduleGroupHoverClose(m.id)
                                }
                              >
                                {groupHoverMessageId === m.id &&
                                  (() => {
                                    // 理由はDM側(dmHoverMessageId)と同じ。
                                    const bubbleEl =
                                      groupBubbleRefs.current[m.id];
                                    const panelEl = groupScrollRef.current;
                                    if (!bubbleEl || !panelEl) return null;
                                    const bubbleRect =
                                      bubbleEl.getBoundingClientRect();
                                    const panelRect =
                                      panelEl.getBoundingClientRect();
                                    const BAR_WIDTH = 180;
                                    const left = Math.min(
                                      Math.max(
                                        bubbleRect.left +
                                          bubbleRect.width / 2 -
                                          BAR_WIDTH / 2,
                                        panelRect.left + 4,
                                      ),
                                      panelRect.right - BAR_WIDTH - 4,
                                    );
                                    return (
                                      <div
                                        className="fixed z-30 flex justify-center gap-0.5 rounded-full bg-slate-800 px-1.5 py-1 shadow-lg"
                                        style={{
                                          left,
                                          top: bubbleRect.top,
                                          width: BAR_WIDTH,
                                          transform:
                                            "translateY(calc(-100% - 4px))",
                                        }}
                                      >
                                        {REACTION_EMOJIS.map((emoji) => (
                                          <button
                                            key={emoji}
                                            type="button"
                                            onClick={() =>
                                              handleGroupReactionSelect(
                                                m,
                                                emoji,
                                              )
                                            }
                                            className="flex h-6 w-6 items-center justify-center rounded-full text-sm hover:bg-slate-700"
                                          >
                                            {emoji}
                                          </button>
                                        ))}
                                      </div>
                                    );
                                  })()}
                              <div
                                ref={(el) => {
                                  groupBubbleRefs.current[m.id] = el;
                                }}
                                onContextMenu={(e) =>
                                  handleGroupMessageContextMenu(e, m)
                                }
                                onTouchStart={(e) =>
                                  handleGroupMessageTouchStart(e, m)
                                }
                                onTouchMove={handleGroupMessageTouchMove}
                                onTouchEnd={handleGroupMessageTouchEnd}
                                onTouchCancel={handleGroupMessageTouchEnd}
                                className={`w-fit max-w-full rounded-lg px-2.5 py-1.5 text-xs transition-shadow ${
                                  m.isSelf
                                    ? "ml-auto bg-emerald-600 text-white"
                                    : "bg-slate-700 text-slate-100"
                                } ${
                                  highlightedGroupMessageId === m.id
                                    ? "ring-2 ring-purple-400"
                                    : ""
                                }`}
                              >
                                {m.imagePath && dmImageLoadFailed[m.id] && (
                                  <button
                                    type="button"
                                    onClick={() => retryDmImageUrl(m.id)}
                                    className={`flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-md bg-slate-600/60 text-[9px] text-slate-300 hover:bg-slate-600 ${
                                      m.message ? "mb-1" : ""
                                    }`}
                                  >
                                    <span>{t("chat.imageLoadFailed")}</span>
                                    <span className="underline">
                                      {t("chat.tapToRetry")}
                                    </span>
                                  </button>
                                )}
                                {m.imagePath && !dmImageLoadFailed[m.id] && (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={dmImageUrls[m.id]}
                                    alt={t("chat.attachedImageAlt")}
                                    loading="lazy"
                                    onClick={() => {
                                      const url = dmImageUrls[m.id];
                                      if (url) openImageLightbox(m.id, url);
                                    }}
                                    onLoad={() => {
                                      setDmImageLoaded((prev) =>
                                        prev[m.id]
                                          ? prev
                                          : { ...prev, [m.id]: true },
                                      );
                                    }}
                                    onError={() => {
                                      if (dmImageUrls[m.id]) {
                                        // eslint-disable-next-line no-console
                                        console.error(
                                          "添付画像の読み込みに失敗しました",
                                          m.id,
                                          dmImageUrls[m.id],
                                        );
                                        setDmImageLoadFailed((prev) => ({
                                          ...prev,
                                          [m.id]: true,
                                        }));
                                      }
                                    }}
                                    className={`block max-h-56 max-w-full rounded-md object-contain ${
                                      m.message ? "mb-1" : ""
                                    } ${
                                      dmImageLoaded[m.id]
                                        ? "cursor-pointer"
                                        : "min-h-16 min-w-16 animate-pulse bg-slate-600"
                                    }`}
                                  />
                                )}
                                <p className="whitespace-pre-wrap break-words">
                                  {renderTextWithMentions(m.message, [
                                    "全員",
                                    ...groupMembers.map((gm) => gm.displayName),
                                  ])}
                                </p>
                              </div>
                              </div>
                              <p className="mt-0.5 text-[10px] text-slate-400">
                                {formatDmMessageTime(m.createdAt, locale)}
                              </p>
                              {groupedReactions.length > 0 && (
                                <div className="mt-0.5 flex flex-wrap gap-1">
                                  {groupedReactions.map((g) => (
                                    <button
                                      key={g.emoji}
                                      type="button"
                                      onClick={() => {
                                        if (g.mine) {
                                          handleGroupReactionSelect(
                                            m,
                                            g.emoji,
                                          );
                                        }
                                      }}
                                      className={`rounded-full border px-1.5 py-0.5 text-[11px] leading-none ${
                                        g.mine
                                          ? "cursor-pointer border-emerald-400 bg-emerald-500/20 text-emerald-100"
                                          : "cursor-default border-slate-600 bg-slate-800/70 text-slate-200"
                                      }`}
                                    >
                                      {g.emoji}
                                    </button>
                                  ))}
                                </div>
                              )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      {groupError && (
                        <p className="border-t border-slate-700 px-3 py-1 text-[10px] text-red-400">
                          {groupError}
                        </p>
                      )}
                      {groupPendingImages.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto border-t border-slate-700 bg-slate-800/60 px-3 py-2">
                          {groupPendingImages.map((p) => (
                            <div
                              key={p.id}
                              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-700/70 py-1 pl-1 pr-2"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setDmLightbox({
                                    messageId: null,
                                    url: p.previewUrl,
                                    loadingFull: false,
                                  })
                                }
                                className="shrink-0"
                                aria-label={t("chat.expandImageAria")}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={p.previewUrl}
                                  alt=""
                                  className="h-8 w-8 rounded object-cover"
                                />
                              </button>
                              <div className="min-w-0 max-w-[110px] text-[10px] text-slate-300">
                                <p className="truncate font-medium">
                                  {p.file.name}
                                </p>
                                {p.width && p.height && (
                                  <p className="text-slate-500">
                                    {p.width}×{p.height}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => cancelGroupPendingImage(p.id)}
                                disabled={groupImageUploading}
                                aria-label={t("chat.removeAttachmentAria")}
                                className="shrink-0 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {groupUploadProgress && (
                        <div className="border-t border-slate-700 bg-slate-800/60 px-3 py-2">
                          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-300">
                            <span>
                              {computeImageSendOverallPercent(
                                groupUploadProgress.index,
                                groupUploadProgress.total,
                                groupUploadProgress.phase,
                                groupUploadProgress.percent,
                              )}
                              %
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{
                                width: `${computeImageSendOverallPercent(
                                  groupUploadProgress.index,
                                  groupUploadProgress.total,
                                  groupUploadProgress.phase,
                                  groupUploadProgress.percent,
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 border-t border-slate-700 p-2">
                        <input
                          ref={groupImageInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = "";
                            if (files.length > 0) stageGroupImages(files);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => groupImageInputRef.current?.click()}
                          disabled={groupImageUploading || groupSending}
                          title={t("chat.attachImageTitle")}
                          aria-label={t("chat.attachImageTitle")}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-600 text-sm font-semibold leading-none text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                        >
                          {groupImageUploading ? "…" : "+"}
                        </button>
                        <div className="relative min-w-0 flex-1">
                          {groupMentionQuery &&
                            groupMentionCandidates.length > 0 && (
                              <div className="absolute bottom-full left-0 right-0 z-30 mb-1 max-h-40 overflow-y-auto rounded-lg bg-slate-800 py-1 text-xs text-white shadow-lg">
                                {groupMentionCandidates.map((c) => (
                                  <button
                                    key={c.key}
                                    type="button"
                                    // mousedownでフォーカスが入力欄から
                                    // 外れる前にonClickより先に発火させ、
                                    // blurでポップアップが消える競合を防ぐ
                                    // (onMouseDownでpreventDefaultして
                                    // フォーカス移動自体を止める)。
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() =>
                                      selectGroupMentionCandidate(c.label)
                                    }
                                    className="block w-full px-3 py-1.5 text-left hover:bg-slate-700"
                                  >
                                    @{c.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          {/* 色付きオーバーレイ(@メンション部分だけ紫色)。
                              クリック等は下の実textareaへ素通しする
                              (pointer-events-none)。実textarea側は文字色を
                              透明にし、キャレットのみ見せることで、見た目上
                              このオーバーレイの色付きテキストだけが見える
                              ようにしている(ネイティブのinput/textareaは
                              文字ごとに色を変えられないための代替手段)。 */}
                          <div
                            aria-hidden
                            className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-transparent bg-slate-800 px-2.5 py-1.5 text-xs text-white"
                          >
                            {renderTextWithMentions(groupInput, [
                              "全員",
                              ...groupMembers.map((m) => m.displayName),
                            ])}
                          </div>
                          <textarea
                            ref={groupInputRef}
                            value={groupInput}
                            onChange={handleGroupInputChange}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (
                                e.key === "Enter" &&
                                groupMentionQuery &&
                                groupMentionCandidates.length > 0
                              ) {
                                e.preventDefault();
                                selectGroupMentionCandidate(
                                  groupMentionCandidates[0].label,
                                );
                                return;
                              }
                              if (e.key === "Escape" && groupMentionQuery) {
                                setGroupMentionQuery(null);
                                return;
                              }
                              if (
                                e.key === "Enter" &&
                                !e.shiftKey &&
                                !e.altKey
                              ) {
                                e.preventDefault();
                                sendGroupMessage();
                              }
                            }}
                            onPaste={(e) => {
                              const items = e.clipboardData?.items;
                              if (!items) return;
                              const imageFiles: File[] = [];
                              for (let i = 0; i < items.length; i++) {
                                const item = items[i];
                                if (item.type.startsWith("image/")) {
                                  const file = item.getAsFile();
                                  if (file) imageFiles.push(file);
                                }
                              }
                              if (imageFiles.length > 0) {
                                e.preventDefault();
                                stageGroupImages(imageFiles);
                              }
                            }}
                            maxLength={500}
                            rows={1}
                            placeholder={t("chat.messagePlaceholder")}
                            className="relative w-full resize-none overflow-hidden rounded-lg border border-slate-600 bg-transparent px-2.5 py-1.5 text-xs text-transparent caret-white outline-none placeholder:text-slate-400 focus:border-slate-400"
                          />
                        </div>
                        <button
                          onClick={sendGroupMessage}
                          disabled={
                            (!groupInput.trim() &&
                              groupPendingImages.length === 0) ||
                            groupSending ||
                            groupImageUploading
                          }
                          className="flex h-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold leading-none text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          {groupImageUploading ? t("chat.sending") : t("chat.send")}
                        </button>
                      </div>
                    </>
                  );
                })()}
          </div>
            )}

            {sidebarTab === "notifications" && (
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-2 pr-3">
                {mentionsLoading && mentions.length === 0 ? (
                  <p className="mt-4 text-center text-[11px] text-slate-500">
                    {t("notifications.loading")}
                  </p>
                ) : mentionsError ? (
                  <p className="mt-4 text-center text-[11px] text-red-400">
                    {mentionsError}
                  </p>
                ) : mentions.length === 0 ? (
                  <p className="mt-4 text-center text-[11px] text-slate-500">
                    {t("notifications.none")}
                  </p>
                ) : (
                  mentions.map((mention) => (
                    <button
                      key={mention.id}
                      type="button"
                      onClick={() => handleMentionClick(mention)}
                      className={`block w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                        mention.readAt
                          ? "border-slate-700 bg-transparent text-slate-300 hover:bg-white/5"
                          : "border-purple-400/60 bg-purple-500/10 text-white hover:bg-purple-500/15"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-semibold">
                          {mention.isEveryone
                            ? t("notifications.mentionedByNameEveryone", {
                                name: mention.mentionerName,
                              })
                            : t("notifications.mentionedByName", {
                                name: mention.mentionerName,
                              })}
                        </span>
                        {!mention.readAt && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-purple-400" />
                        )}
                      </div>
                      {mention.messagePreview && (
                        <p className="mt-1 truncate text-[11px] text-slate-300">
                          {truncateForPreview(mention.messagePreview)}
                        </p>
                      )}
                      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className="min-w-0 truncate">
                          {mention.groupId
                            ? `👥 ${mention.groupName}`
                            : t("notifications.groupChatLabel")}
                        </span>
                        <span className="shrink-0">
                          {formatDmListTime(mention.createdAt, locale)}
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {sidebarTab === "settings" && (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-2 pr-3">
                <div>
                  <p className="mb-2 text-xs font-semibold text-slate-400">
                    {t("settings.avatarLabel")}
                  </p>
                  <div className="mb-3 flex rounded-lg bg-slate-800 p-1 text-xs font-semibold">
                    <button
                      type="button"
                      disabled={avatarPickerLocked}
                      onClick={() => handleSetAvatarMode("avatar")}
                      className={`flex-1 rounded-md py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        settingsAvatarMode === "avatar"
                          ? "bg-slate-600 text-white"
                          : "text-slate-400"
                      }`}
                    >
                      {t("settings.avatarModeAvatar")}
                    </button>
                    <button
                      type="button"
                      disabled={avatarPickerLocked}
                      onClick={() => handleSetAvatarMode("icon")}
                      className={`flex-1 rounded-md py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        settingsAvatarMode === "icon"
                          ? "bg-slate-600 text-white"
                          : "text-slate-400"
                      }`}
                    >
                      {t("settings.avatarModeIcon")}
                    </button>
                  </div>

                  {settingsAvatarMode === "avatar" ? (
                    <AvatarPicker
                      selected={settingsAvatar}
                      onSelect={handleSelectAvatar}
                      disabled={avatarPickerLocked}
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <div className="h-20 w-20 overflow-hidden rounded-full border-2 border-slate-600 bg-slate-800">
                        {settingsIconUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={settingsIconUrl}
                            alt={t("settings.avatarModeIcon")}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-slate-300">
                            {settingsNameInput.trim().slice(0, 1) || "?"}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="cursor-pointer rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800">
                          {iconUploading
                            ? t("settings.iconUploading")
                            : t("settings.iconUploadButton")}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            disabled={iconUploading}
                            onChange={handleIconFileChange}
                          />
                        </label>
                        {settingsIconUrl && (
                          <button
                            type="button"
                            onClick={() => setShowDeleteIconConfirm(true)}
                            className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                          >
                            {t("common.delete")}
                          </button>
                        )}
                      </div>
                      <p className="text-center text-[10px] text-slate-500">
                        {t("settings.iconSquareHint")}
                      </p>
                      {iconUploadError && (
                        <p className="text-center text-[10px] text-red-400">
                          {iconUploadError}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold text-slate-400">
                    {t("settings.carLabel")}
                  </p>
                  <CarPicker selected={settingsCar} onSelect={handleSelectCar} />
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold text-slate-400">
                    {t("settings.displayNameLabel")}
                  </p>
                  <input
                    value={settingsNameInput}
                    onChange={(e) => setSettingsNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        commitDisplayName();
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={commitDisplayName}
                    placeholder={t("lobby.namePlaceholder")}
                    maxLength={DISPLAY_NAME_MAX_LENGTH}
                    className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white outline-none focus:border-slate-400"
                  />
                </div>

                <div className="flex gap-4">
                  <div>
                    <p className="mb-2 text-xs font-semibold text-slate-400">
                      {t("settings.statusLabel")}
                    </p>
                    <div className="flex flex-col gap-2">
                      {(
                        Object.keys(PRESENCE_STATUS_LABELS) as PresenceStatus[]
                      ).map((status) => (
                        <label
                          key={status}
                          className="flex items-center gap-2 text-sm text-slate-200"
                        >
                          <input
                            type="radio"
                            name="presence-status"
                            value={status}
                            checked={settingsStatus === status}
                            onChange={() => handleSelectStatus(status)}
                          />
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-full"
                            style={{
                              backgroundColor: PRESENCE_STATUS_COLORS[status],
                            }}
                          />
                          {t(`presence.${status}`)}
                        </label>
                      ))}
                    </div>

                    {/* ノイズ抑制フィルター(2026-10追加)。効果の感じ方が
                        環境によって分かれるため、その場でON/OFFできる
                        設定として用意する(他の設定と違い「保存する」
                        ボタンを待たず、チェックした瞬間に反映される)。 */}
                    <div className="mt-4">
                      <p className="mb-2 text-xs font-semibold text-slate-400">
                        {t("settings.micLabel")}
                      </p>
                      <label className="flex items-center gap-2 text-sm text-slate-200">
                        <input
                          type="checkbox"
                          checked={noiseFilterEnabled}
                          onChange={(e) =>
                            setNoiseFilterEnabled(e.target.checked)
                          }
                        />
                        {t("settings.noiseSuppressionLabel")}
                      </label>
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="mb-2 text-xs font-semibold text-slate-400">
                      {t("settings.speechBubbleLabel")}
                    </p>
                    <label className="mb-2 flex items-center gap-2 text-sm text-slate-200">
                      <input
                        type="checkbox"
                        checked={settingsShowMessage}
                        onChange={(e) =>
                          handleToggleShowMessage(e.target.checked)
                        }
                      />
                      {t("settings.showLabel")}
                    </label>
                    <input
                      value={settingsMessageInput}
                      onChange={(e) =>
                        setSettingsMessageInput(
                          e.target.value.slice(0, MESSAGE_MAX_LENGTH),
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitBubbleMessage();
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={commitBubbleMessage}
                      maxLength={MESSAGE_MAX_LENGTH}
                      placeholder={t("settings.bubbleContentPlaceholder")}
                      className="w-full rounded-lg border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-white outline-none focus:border-slate-400"
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      {t("settings.charCount", {
                        count: String(settingsMessageInput.length),
                        max: String(MESSAGE_MAX_LENGTH),
                      })}
                    </p>

                    <div className="mt-4">
                      <p className="mb-2 text-xs font-semibold text-slate-400">
                        言語/Language
                      </p>
                      <select
                        value={locale}
                        onChange={(e) => {
                          const next = e.target.value as Locale;
                          setLocale(next);
                          saveLocale(next);
                        }}
                        className="w-full rounded-lg border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-white outline-none focus:border-slate-400"
                      >
                        <option value="ja">{t("lang.japanese")}</option>
                        <option value="en">{t("lang.english")}</option>
                      </select>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setShowBugReportModal(true)}
                  className="w-full rounded-lg bg-slate-800 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700"
                >
                  {t("bugReport.title")}
                </button>

                {(isAccountAdmin || showMasterPanelLink) && (
                  <div className="space-y-2 border-t border-slate-700 pt-4">
                    {/* ユーザー要望(2026-11-25)。見出しの表示条件は、この
                        まとまり自体の表示条件(isAccountAdmin ||
                        showMasterPanelLink)と同じにする(中のボタンが1つも
                        出ない人には見出しも出さない)。見た目は同じパネルの
                        他の見出し〈マイク・ステータス等〉と同じclassを使う。
                        段階E-4(2026-11-25)で、運営者がメンバーとして入る
                        ルームでも「マスター画面へ」だけが出るよう、isMaster
                        からshowMasterPanelLinkに変更した。 */}
                    <p className="mb-2 text-xs font-semibold text-slate-400">
                      {t("settings.adminMenu")}
                    </p>
                    {isAccountAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowAdminOccupantsModal(true)}
                        className="block w-full rounded-lg bg-slate-800 py-2 text-center text-sm font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        {t("room.showOccupants")}
                      </button>
                    )}
                    {isAccountAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowAdminInviteRoomModal(true)}
                        className="block w-full rounded-lg bg-slate-800 py-2 text-center text-sm font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        {t("room.inviteRoomModalTitle")}
                      </button>
                    )}
                    {isAccountAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowAdminBillingModal(true)}
                        className="block w-full rounded-lg bg-slate-800 py-2 text-center text-sm font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        {t("room.billingModalTitle")}
                      </button>
                    )}
                    {isAccountAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowAdminAnnouncementsModal(true)}
                        className="relative block w-full rounded-lg bg-slate-800 py-2 text-center text-sm font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        {t("room.announcementsModalTitle")}
                        {hasUnreadAnnouncements && (
                          <span
                            aria-label={t("admin.unreadAnnouncementsAria")}
                            className="absolute right-2 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-red-500"
                          />
                        )}
                      </button>
                    )}
                    {showMasterPanelLink && (
                      <button
                        type="button"
                        onClick={handleGoToMasterButtonClick}
                        disabled={isStoppingRecording}
                        className="block w-full rounded-lg bg-emerald-900/40 py-2 text-center text-sm font-semibold text-emerald-300 hover:bg-emerald-900/60 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {t("room.goToMasterPanel")}
                      </button>
                    )}
                  </div>
                )}
                <div className="space-y-2 border-t border-slate-700 pt-4">
                  <button
                    type="button"
                    onClick={handleLogoutButtonClick}
                    disabled={isStoppingRecording || isLoggingOut}
                    className="block w-full rounded-lg border border-slate-700 py-2 text-center text-sm font-semibold text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isLoggingOut ? t("admin.loggingOut") : t("admin.logout")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* サイドバーのリサイズハンドル(PC版のみ)。下限は既存の固定幅
            (SIDEBAR_MIN_WIDTH)、上限は画面幅の50%。 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("room.sidebarResizeAria")}
          onPointerDown={handleSidebarResizeStart}
          onPointerMove={handleSidebarResizeMove}
          onPointerUp={handleSidebarResizeEnd}
          onPointerCancel={handleSidebarResizeEnd}
          className="hidden w-[3px] shrink-0 cursor-col-resize touch-none bg-slate-700 hover:bg-emerald-500 active:bg-emerald-500 sm:order-2 sm:block"
        />
      </div>

      {/* チャット添付画像の拡大プレビュー。送受信済み画像はmessageIdありで
          保存ボタンを表示し、送信前プレビュー(dmPendingImage由来)は
          messageIdがnullのため保存ボタンを出さない(手元のファイルを
          そのまま保存できても意味が無いため)。 */}
      {dmLightbox && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/90 p-4"
          onClick={() => setDmLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setDmLightbox(null)}
            aria-label={t("room.closeAria")}
            className="absolute right-4 top-4 text-2xl text-white hover:text-slate-300"
          >
            ✕
          </button>
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={dmLightbox.url}
              alt={t("chat.attachedImageAlt")}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[80vh] max-w-full rounded-lg object-contain"
            />
            {/* サムネイルを仮表示しつつ、裏で元画像(フル解像度)を取得中 */}
            {dmLightbox.loadingFull && (
              <div className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-1 text-[11px] text-white">
                {t("chat.imageLoading")}
              </div>
            )}
          </div>
          {dmLightbox.messageId && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                downloadDmLightboxImage();
              }}
              disabled={dmLightboxDownloading}
              className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            >
              {dmLightboxDownloading ? t("chat.imageSaving") : t("chat.saveImage")}
            </button>
          )}
        </div>
      )}

      {/* DMメッセージのコピーメニュー用の背景(外側タップで閉じる)。
          部分コピーモード中は選択ハンドルのドラッグ操作を妨げてしまう
          ため、この全画面divは出さない(外側タップでの閉じる処理は
          下のdocumentレベルのpointerdownリスナーで代替する)。 */}
      {dmContextMenu && (
        <div className="fixed inset-0 z-40" onClick={closeDmCopyUi} />
      )}

      {/* DMメッセージの右クリック/長押しメニュー */}
      {dmContextMenu &&
        (() => {
          const point = getDmBubbleTopRight(dmContextMenu.message.id);
          if (!point) return null;
          // メニュー幅を固定し、本来は吹き出しの右上端に右揃えする位置
          // (point.x - MENU_WIDTH)を、画面左右端からはみ出さないよう
          // クランプする(groupContextMenuの左右クランプと同じ考え方。
          // スマホで画面左端に近い相手メッセージの吹き出しにこのメニューを
          // 出すと、絵文字ボタンが画面外に出て押せなくなっていたため)。
          const MENU_WIDTH = 160;
          const panelRect = dmScrollRef.current?.getBoundingClientRect();
          const minLeft = (panelRect?.left ?? 0) + 8;
          const maxLeft = (panelRect?.right ?? window.innerWidth) - MENU_WIDTH - 8;
          const left = Math.min(Math.max(point.x - MENU_WIDTH, minLeft), maxLeft);
          return (
            <div
              className="fixed z-50 w-40 overflow-hidden rounded-lg bg-slate-800 text-xs font-semibold text-white shadow-xl"
              style={{
                left,
                top: point.y,
                transform: "translateY(calc(-100% - 6px))",
              }}
            >
              {dmContextMenu.source === "touch" && (
                // スマホの長押しは既存のコピー/編集/削除メニューと同じ
                // ジェスチャーのため、絵文字リアクションの選択もこの
                // メニューの先頭にまとめる(PCはホバーバーで別途対応)。
                <div className="flex items-center justify-center gap-0.5 border-b border-slate-700 px-1.5 py-1.5">
                  {REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() =>
                        handleDmReactionSelect(dmContextMenu.message, emoji)
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-full text-base hover:bg-slate-700"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
              {dmContextMenu.source === "mouse" && dmContextMenu.selectedText ? (
                // PCで既に範囲選択済みの状態から開いた場合は、その場コピー
                // だけを1項目で出す(「部分コピー」との二度手間を避ける)。
                <button
                  type="button"
                  onClick={() => {
                    copyDmText(dmContextMenu.selectedText);
                    closeDmCopyUi();
                  }}
                  className="block w-full px-3 py-2 text-left hover:bg-slate-700"
                >
                  {t("chat.selectionCopy")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      copyDmText(dmContextMenu.message.message);
                      closeDmCopyUi();
                    }}
                    className="block w-full px-3 py-2 text-left hover:bg-slate-700"
                  >
                    {t("common.copy")}
                  </button>
                  {dmContextMenu.source === "touch" && (
                    // スマホの長押しには「事前選択」が無いため、部分選択に
                    // 入るための入口として部分コピーを出す。
                    <button
                      type="button"
                      onClick={() => {
                        setDmSelectionModeMessageId(dmContextMenu.message.id);
                        setDmContextMenu(null);
                      }}
                      className="block w-full border-t border-slate-700 px-3 py-2 text-left hover:bg-slate-700"
                    >
                      {t("chat.partialCopy")}
                    </button>
                  )}
                </>
              )}
              {dmContextMenu.message.isSelf && (
                // 自分が送信したメッセージにのみ、編集・削除を出す。
                <>
                  <button
                    type="button"
                    onClick={() => {
                      startEditDmMessage(dmContextMenu.message);
                      closeDmCopyUi();
                    }}
                    className="block w-full border-t border-slate-700 px-3 py-2 text-left hover:bg-slate-700"
                  >
                    {t("common.edit")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = dmContextMenu.message;
                      closeDmCopyUi();
                      if (window.confirm(t("chat.deleteConfirm"))) {
                        deleteDmMessage(target);
                      }
                    }}
                    className="block w-full border-t border-slate-700 px-3 py-2 text-left text-red-300 hover:bg-slate-700"
                  >
                    {t("common.delete")}
                  </button>
                </>
              )}
            </div>
          );
        })()}

      {/* スマホ用移動ボタン(sm以上の画面では非表示)。参加者一覧
          ドロワー(ハンバーガーメニュー)を開いている間はトーク画面と
          重なって送信ボタンが押せなくなるため非表示にする。 */}
      {!showParticipants && (
        <TouchControls
          onPress={handleTouchPress}
          onRelease={handleTouchRelease}
        />
      )}

      {/* スマホ用の車ON/OFFボタン(sm以上の画面では非表示)。PCのshift+x
          ショートカットに相当する。画面左下、移動ボタン(右下)とは
          反対側に置く。 */}
      {!showParticipants && (
        <button
          type="button"
          onClick={toggleCar}
          aria-label={
            selfPlayer?.carVisible ? t("room.carOnAria") : t("room.carOffAria")
          }
          className={`fixed bottom-8 left-8 z-50 flex h-14 w-14 items-center justify-center rounded-full text-2xl backdrop-blur-sm select-none active:bg-white/50 sm:hidden ${
            selfPlayer?.carVisible ? "bg-emerald-500/70" : "bg-white/25"
          }`}
        >
          🚗
        </button>
      )}

      {/* 相手の音声を再生する非表示要素(自動接続された分だけ生成) */}
      {Object.entries(remoteStreams).map(([peerId, stream]) => (
        <RemoteAudio key={peerId} stream={stream} />
      ))}

      {/* 画面共有・ビデオ通話:全画面表示 */}
      {expandedMedia &&
        (() => {
          const streamMap =
            expandedMedia.kind === "screen"
              ? remoteScreenStreams
              : remoteCallStreams;
          const stream = streamMap[expandedMedia.peerId];
          if (!stream) return null;
          // ヘッダー(h-16)は隠さずに残す(2026-09報告により変更。以前は
          // inset-0で画面全体を覆っていた)。ヘッダーから下だけを全画面
          // 表示エリアにする。
          return (
            <div className="fixed inset-x-0 bottom-0 top-16 z-50 flex items-center justify-center bg-black">
              {expandedMedia.kind === "screen" ? (
                // 画面共有は拡大縮小できるようにする(会議画面の共有エリアと
                // 同じ考え方:transform: scaleではなく実際のレイアウトサイズを
                // 変えて、はみ出した部分もoverflow-autoで本当にスクロール
                // できるようにする)。親をflex items-center/justify-centerで
                // 中央寄せすると、はみ出した領域の開始側(上・左)だけ
                // スクロールで届かなくなる既知の挙動があるため、親の中央
                // 寄せはやめて子側のmargin: autoで中央寄せする(2026-09報告)。
                <div className="absolute inset-0 flex overflow-auto">
                  <div
                    className="m-auto flex shrink-0 items-center justify-center"
                    style={{
                      width: `${fullscreenZoom * 100}%`,
                      height: `${fullscreenZoom * 100}%`,
                    }}
                  >
                    <RemoteVideo
                      stream={stream}
                      className="h-full w-full object-contain"
                    />
                  </div>
                </div>
              ) : (
                <RemoteVideo stream={stream} className="h-full w-full object-cover" />
              )}
              <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
                {expandedMedia.kind === "screen" && (
                  <>
                    <button
                      onClick={() =>
                        setFullscreenZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))
                      }
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-lg text-white hover:bg-black/80"
                      aria-label={t("screenShare.shrinkFullscreenAria")}
                    >
                      −
                    </button>
                    <button
                      onClick={() =>
                        setFullscreenZoom((z) => Math.min(2.5, Math.round((z + 0.1) * 10) / 10))
                      }
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-lg text-white hover:bg-black/80"
                      aria-label={t("screenShare.expandFullscreenAria")}
                    >
                      ＋
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    setExpandedMedia(null);
                    // 画面共有は視聴終了と同時に購読も止める(見ている人が
                    // いない間は不要な帯域を使わないため)。ただし会議画面
                    // モーダルの「全画面」から開いた場合は、閉じるとモーダルに
                    // 戻るだけで視聴自体は継続しているため購読を維持する。
                    if (expandedMedia.kind === "screen" && !expandedMedia.fromMeetingView) {
                      setSelectedScreenSharerId(null);
                    }
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-lg text-white hover:bg-black/80"
                  aria-label={t("screenShare.closeFullscreenAria")}
                >
                  ✕
                </button>
              </div>
            </div>
          );
        })()}

      {/* 会議室の入室確認ポップアップ */}
      {pendingMeetingEntry && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-[260px] rounded-xl bg-white p-6 text-center shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("meeting.joinConfirmTitle")}
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={() => declineMeetingEntry(pendingMeetingEntry.zoneId)}
                className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                type="button"
                onClick={() => confirmMeetingEntry(pendingMeetingEntry.zoneId)}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                {t("common.yes")}
                <br />
                (Enter)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 全体アナウンス機能をONにする際の確認ポップアップ(2026-09追加)。
          ルーム内全員に音声が届く操作のため、誤操作防止に確認を挟む。 */}
      {showAnnouncementConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="max-w-sm rounded-xl bg-white p-6 text-left shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("announcement.enableConfirmTitle")}
              <br />
              <span className="text-xs font-normal text-slate-500">
                {t("announcement.enableConfirmBody")}
              </span>
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={declineAnnouncementOn}
                className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                type="button"
                onClick={confirmAnnouncementOn}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                {t("common.yes")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 画面録画を開始する際の確認ポップアップ(2026-10追加)。注意書きが
          長いため、他の確認ポップアップ(text-center)とは異なり左寄せに
          する(2026-10報告)。 */}
      {showBugReportModal && (
        <BugReportModal
          reporterUserId={authUserIdRef.current}
          reporterName={settingsNameInput.trim()}
          onClose={() => setShowBugReportModal(false)}
        />
      )}

      {/* 管理画面モーダル化 M-1(2026-11)。showAdminOccupantsModalがtrueの
          間だけマウントされる(= next/dynamicのチャンクもこの時点で初めて
          fetchされ、閉じればアンマウントされてpresence更新の影響も受け
          なくなる)。adminOccupantsはshowAdminOccupantsModalがfalseの間は
          常に空配列を返すuseMemoのため、開いている間だけ一覧生成コストが
          発生する(components/AvatarSpace.tsx:1972-1999のadminOccupants参照)。 */}
      {showAdminOccupantsModal && (
        <AdminOccupantsModal
          occupants={adminOccupants}
          roomId={roomId}
          onClose={() => setShowAdminOccupantsModal(false)}
        />
      )}

      {/* 管理画面モーダル化 M-3(2026-11)。招待URL・招待者名・ルーム
          デザインの表示・変更。このモーダル自身はRealtimeチャンネルを
          一切購読しない(読み取り・操作はすべてServer Action経由)。 */}
      {showAdminInviteRoomModal && (
        <AdminInviteRoomModal
          onClose={() => setShowAdminInviteRoomModal(false)}
        />
      )}

      {/* 管理画面モーダル化 M-4(2026-11)。契約プラン・支払い方法・請求
          履歴。このモーダル自身はRealtimeチャンネルを一切購読しない
          (読み取り・操作はすべてServer Action経由)。決済・請求ポータル
          への遷移は同じタブで行うため、開いている間だけマウントする
          (閉じれば次に開くまで再度チャンクが必要になるが、会議室の
          接続とは無関係)。 */}
      {showAdminBillingModal && (
        <AdminBillingModal
          onClose={() => setShowAdminBillingModal(false)}
          isRecordingOwnerRecording={recordingOwnerId === selfId.current}
          isStoppingRecording={isStoppingRecording}
        />
      )}

      {/* 管理画面モーダル化 M-5(2026-11)。お知らせの一覧・既読操作。
          このモーダル自身もRealtimeチャンネルを一切購読しない
          (読み取り・操作はすべてServer Action経由)。閉じた時に未読の
          有無を再取得し、設定パネル・左上タブの印を最新化する。 */}
      {showAdminAnnouncementsModal && (
        <AdminAnnouncementsModal
          onClose={() => {
            setShowAdminAnnouncementsModal(false);
            getHasUnreadAnnouncements(locale).then((result) => {
              if (result.ok) setHasUnreadAnnouncements(result.hasUnread);
            });
          }}
        />
      )}

      {showRecordConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="max-w-2xl rounded-xl bg-white p-6 text-left shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("recording.startConfirmTitle")}
              <br />
              <span className="text-xs font-normal text-slate-500">
                {t("recording.startConfirmBodyLine1")}
                <br />
                {t("recording.startConfirmBodyLine2")}
              </span>
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={declineStartRecording}
                className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                type="button"
                onClick={confirmStartRecording}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500"
              >
                {t("common.yes")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 録画中に会議エリアから出ようとした際の確認(2026-10追加)。 */}
      {showExitZoneWhileRecordingConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="max-w-sm rounded-xl bg-white p-6 text-left shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("recording.leaveWhileRecordingTitle")}
              <br />
              <span className="text-xs font-normal text-slate-500">
                {t("recording.leaveWhileRecordingBody")}
              </span>
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={declineExitZoneWhileRecording}
                className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                type="button"
                onClick={confirmExitZoneWhileRecording}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500"
              >
                {t("common.yes")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 録画中に「退室」ボタンを押した際の確認(2026-10追加、録画開始者
          の場合のみ)。 */}
      {showLeaveRoomWhileRecordingConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="max-w-sm rounded-xl bg-white p-6 text-left shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("recording.exitRoomWhileRecordingTitle")}
              <br />
              <span className="text-xs font-normal text-slate-500">
                {t("recording.leaveWhileRecordingBody")}
              </span>
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={declineLeaveRoomWhileRecording}
                className="rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                type="button"
                onClick={confirmLeaveRoomWhileRecording}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500"
              >
                {t("common.yes")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 施錠者以外が鍵を操作しようとした際のエラー(3秒で自動的に消える) */}
      {lockPermissionError && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4">
          <div className="rounded-lg bg-black/80 px-4 py-2 text-center text-sm text-white shadow-xl">
            {t("recording.lockErrorMessage")}
          </div>
        </div>
      )}

      {/* プラン変更による強制退出の通知(最前面に表示し、少ししてから
          window.location.reload()で新プランの制限を反映し直す) */}
      {/* ワープ演出:一瞬暗転させてから元に戻る(瞬間移動そのものは
          裏で即座に行われる)。常にマウントしたままopacityだけ切り替える
          ことで、CSSのtransitionがきちんと効くようにしている。 */}
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-0 z-[90] bg-black transition-opacity duration-200 ${
          warpFading ? "opacity-100" : "opacity-0"
        }`}
      />

      {forceLeaveMessage && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 text-center shadow-xl">
            <p className="text-sm font-semibold text-slate-800">
              {forceLeaveMessage}
            </p>
          </div>
        </div>
      )}

      {/* IndigoPro位置情報WSサーバーの接続終了通知(2026-11追加)。
          forceLeaveMessageと違い全画面ブロックはしない(位置同期が止まる
          だけでチャット・通話は引き続き使えるため)。手動での再読み込みを
          促す非ブロッキングの通知バー。 */}
      {indigoTerminalMessage && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4">
          <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-lg bg-black/80 px-4 py-2 text-sm text-white shadow-xl">
            <span>{indigoTerminalMessage}</span>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="shrink-0 rounded bg-white/20 px-2 py-1 text-xs font-semibold hover:bg-white/30"
            >
              再読み込み
            </button>
          </div>
        </div>
      )}

      {/* グループチャット作成モーダル */}
      {showCreateGroupModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-base font-bold text-slate-800">
              {t("group.createModalTitle")}
            </h2>
            <hr className="mb-4 mt-2 border-slate-200" />

            <p className="mb-2 text-xs font-semibold text-slate-500">
              {t("group.participantsHint")}
            </p>
            <div className="mb-4 max-h-64 space-y-1 overflow-y-auto">
              {playerList.filter((p) => p.id !== selfId.current && p.userId)
                .length === 0 && (
                <p className="text-xs text-slate-500">
                  {t("group.noOtherParticipants")}
                </p>
              )}
              {playerList
                .filter((p) => p.id !== selfId.current && p.userId)
                .map((p) => (
                  <label
                    key={p.id}
                    className="flex items-center gap-2 rounded px-1 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={createGroupSelectedIds.has(p.userId as string)}
                      onChange={(e) => {
                        const userId = p.userId as string;
                        setCreateGroupSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(userId);
                          else next.delete(userId);
                          return next;
                        });
                      }}
                    />
                    <span className="truncate">{p.name}</span>
                  </label>
                ))}
            </div>

            {createGroupError && (
              <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                {createGroupError}
              </p>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => {
                  setShowCreateGroupModal(false);
                  setCreateGroupError(null);
                }}
                className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleCreateGroup}
                disabled={createGroupSelectedIds.size === 0 || creatingGroup}
                className="flex-1 rounded-lg bg-slate-900 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
              >
                {creatingGroup ? t("group.creating") : t("group.create")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* グループ一覧の右クリックメニュー */}
      {groupContextMenu && (
        <div
          className="fixed z-[70] w-40 overflow-hidden rounded-lg bg-slate-800 text-sm text-white shadow-xl"
          style={{
            // スマホ画面右端から出た項目を長押しした場合、メニュー(幅160px)
            // が画面外にはみ出さないよう、右端に余白(12px)を残してクランプ
            // する(左端も同様に余白を確保する)。
            left: Math.min(
              Math.max(groupContextMenu.x, 12),
              window.innerWidth - 160 - 12,
            ),
            top: groupContextMenu.y,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const current = chatThreads.find(
                (t) => t.threadId === groupContextMenu.groupId,
              );
              setRenamingGroupId(groupContextMenu.groupId);
              setRenameGroupInput(current?.threadName ?? "");
              setRenameGroupError(null);
              setGroupContextMenu(null);
            }}
            className="block w-full px-3 py-2 text-left hover:bg-slate-700"
          >
            {t("group.renameMenuItem")}
          </button>
          <button
            type="button"
            onClick={() => {
              setLeavingGroupId(groupContextMenu.groupId);
              setLeaveGroupError(null);
              setGroupContextMenu(null);
            }}
            className="block w-full border-t border-slate-700 px-3 py-2 text-left text-red-300 hover:bg-slate-700"
          >
            {t("group.leaveMenuItem")}
          </button>
        </div>
      )}

      {/* グループメッセージの長押しメニュー(絵文字リアクションのみ)。
          グループメッセージには元々コピー/編集/削除メニューが無いため、
          dmContextMenuと違いこのメニューは絵文字選択専用。 */}
      {groupMessageContextMenu && (
        <div
          className="fixed inset-0 z-40"
          onClick={() => setGroupMessageContextMenu(null)}
        />
      )}
      {groupMessageContextMenu &&
        (() => {
          const point = getGroupBubbleTopRight(
            groupMessageContextMenu.message.id,
          );
          if (!point) return null;
          // DMの長押しメニューと同じ理由で、画面左右端からはみ出さない
          // ようクランプする。
          const MENU_WIDTH = 200;
          const panelRect = groupScrollRef.current?.getBoundingClientRect();
          const minLeft = (panelRect?.left ?? 0) + 8;
          const maxLeft = (panelRect?.right ?? window.innerWidth) - MENU_WIDTH - 8;
          const left = Math.min(Math.max(point.x - MENU_WIDTH, minLeft), maxLeft);
          return (
            <div
              className="fixed z-50 flex w-[200px] items-center justify-center gap-0.5 rounded-full bg-slate-800 px-1.5 py-1.5 shadow-xl"
              style={{
                left,
                top: point.y,
                transform: "translateY(calc(-100% - 6px))",
              }}
            >
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() =>
                    handleGroupReactionSelect(
                      groupMessageContextMenu.message,
                      emoji,
                    )
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-full text-base text-white hover:bg-slate-700"
                >
                  {emoji}
                </button>
              ))}
            </div>
          );
        })()}

      {/* グループ名変更モーダル */}
      {renamingGroupId && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-base font-bold text-slate-800">
              {t("group.renameModalTitle")}
            </h2>
            <hr className="mb-4 mt-2 border-slate-200" />
            <input
              value={renameGroupInput}
              onChange={(e) => setRenameGroupInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleRenameGroupSave()}
              maxLength={100}
              placeholder={t("group.namePlaceholder")}
              className="mb-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
            />
            {renameGroupError && (
              <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                {renameGroupError}
              </p>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => setRenamingGroupId(null)}
                className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleRenameGroupSave}
                disabled={renamingGroupSaving}
                className="flex-1 rounded-lg bg-slate-900 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
              >
                {renamingGroupSaving ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* グループ退出の確認モーダル */}
      {leavingGroupId && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 text-center shadow-xl">
            <p className="mb-4 text-sm font-semibold text-slate-800">
              {t("group.leaveConfirmTitle")}
              <br />
              {t("group.leaveConfirmBody")}
            </p>
            {leaveGroupError && (
              <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                {leaveGroupError}
              </p>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => setLeavingGroupId(null)}
                className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleLeaveGroupConfirm}
                disabled={leavingGroupBusy}
                className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {leavingGroupBusy ? t("group.leaving") : t("group.leave")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* アイコン削除の確認モーダル */}
      {showDeleteIconConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-xs rounded-xl bg-white p-5 shadow-xl">
            <p className="mb-4 text-left text-sm font-semibold text-slate-800">
              {t("settings.iconDeleteConfirm")}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setShowDeleteIconConfirm(false)}
                className="flex-1 rounded-lg bg-slate-200 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-300"
              >
                {t("common.no")}
              </button>
              <button
                onClick={handleDeleteIconConfirm}
                className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-500"
              >
                {t("common.yes")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

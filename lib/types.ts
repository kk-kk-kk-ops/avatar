// 在席ステータス(通話可能/取込み中/離席中/チャットのみ可)。参加者一覧の
// 丸アイコンの色に使う。chatOnlyは表示上のステータスのみで、現状は
// マイク・ビデオ通話・画面共有を実際に制限する機能は持たない(work
// エリアのような強制OFFとは別物)。
export type PresenceStatus = "available" | "busy" | "away" | "chatOnly";

// アバター空間内での自分の表示方式(2026-10追加)。"avatar"は従来通りの
// 向きごとスプライト(AVATAR_IMAGES)、"icon"はユーザーがアップロードした
// 正方形画像を丸枠で表示する。
export type AvatarMode = "avatar" | "icon";

export type PlayerState = {
  id: string; // ブラウザごとのランダムID(ゲストID)
  userId?: string; // 認証済みSupabaseユーザーの安定ID(auth.uid())。DMの
  // 宛先特定に使う(idはリロードのたびに変わるため宛先には使えない)。
  name: string;
  color: string;
  x: number;
  y: number;
  dir: "up" | "down" | "left" | "right";
  moving: boolean;
  message?: string; // 吹き出しの内容(最大20文字)
  showMessage?: boolean; // 吹き出しを常時表示するかどうか(設定画面のチェックボックスで切り替え)
  meetingZoneId?: string | null; // 現在いるミーティングエリアのID(いなければnull)
  lockedMeetingZoneId?: string | null; // 施錠中の会議室(conference)ゾーンID。
  // このフィールドをpresence上に持たせることで、施錠者が異常切断した際も
  // presenceのleave検知だけで自動的に解錠扱いになる(専用の後始末処理が不要)。
  lockedMeetingZoneAt?: number; // 施錠した時刻(Date.now())。ほぼ同時に
  // 複数人が施錠ボタンを押した際、presence反映のラグにより一時的に
  // 複数人が同じゾーンを施錠済み扱いになることがあるため、最も早く
  // 施錠した人だけを「本当の施錠者」とみなす決定的な判定に使う
  // (getConferenceZoneLocker参照)。
  micOn?: boolean; // マイクが現在ONかどうか(相手にも表示する)
  // 全体アナウンス機能がONかどうか(2026-09追加、相手にも表示する)。
  // ONの間は、物理的に全体アナウンスエリアにいるのと同じ扱いで、
  // マイクもONであれば距離・エリアに関わらずルーム内全員に音声が届く。
  announcementOn?: boolean;
  // 画面録画中かどうか(2026-10追加、相手にも表示する)。presence上に
  // 持たせることで、録画開始後に入室してきた参加者にも「現在録画中」が
  // 即座に伝わり(broadcastは入室前のイベントを後から受け取れないため)、
  // 録画開始者が異常切断した場合もlockedMeetingZoneIdと同じくpresenceの
  // leave検知で自動的に解除扱いになる。
  recordingOn?: boolean;
  sharingScreen?: boolean; // 画面共有中かどうか(相手にも表示する)
  // 画面共有開始時点の静止画プレビュー(dataURL)。broadcastは後から入室
  // した人には届かないため、presence経由でも渡せるようここに乗せる。
  screenPreviewDataUrl?: string | null;
  inCall?: boolean; // ビデオ通話中かどうか(相手にも表示する)
  watchingScreen?: boolean; // 誰かの画面共有を視聴中かどうか(マスター画面の集計用)
  avatarImage?: string; // 選択したアバター画像のパス(例: /avatar/goo.png)。
  // avatarModeが"icon"の場合は、アップロードしたアイコン画像の公開URLを
  // 保持する(このフィールドを兼用し、新規にフィールドを増やさない)。
  avatarMode?: AvatarMode; // 未設定時は"avatar"扱い(getAvatarDisplayMode参照)
  status?: PresenceStatus; // 在席ステータス(未設定時はavailable扱い)
  carImage?: string; // 選択した車画像のフォルダパス(例: /car/car1)
  carVisible?: boolean; // 「shift+x」で車に乗った状態を表示中かどうか(相手にも表示する)
  // 文字起こしモデル(sherpa-onnx)のローカルでの準備状況(2026-10追加、
  // 相手にも表示する)。本人のビデオ枠の右下に小さいバッジで表示する
  // ("downloading"/"initializing"は準備中、"ready"は準備完了)。
  // "idle"/"error"/未設定の場合はバッジを出さない。
  transcriptionStatus?: "downloading" | "initializing" | "ready";
  // 段階0(docs/realtime-authorization-plan.md 6-2節)。古い画面が
  // どれだけ残っているかを管理画面・マスター画面で把握するための情報。
  // 段階0導入前から開かれていたタブはこの2つを送らない(「版不明」として
  // 扱う)。
  buildGeneration?: number;
  deploymentId?: string | null;
};

export const PRESENCE_STATUS_COLORS: Record<PresenceStatus, string> = {
  available: "#22c55e", // 緑:通話可能
  busy: "#ef4444", // 赤:取込み中
  away: "#eab308", // 黄:離席中
  chatOnly: "#3b82f6", // 青:チャットのみ可
};

export const PRESENCE_STATUS_LABELS: Record<PresenceStatus, string> = {
  available: "通話可能",
  busy: "取込み中",
  away: "離席中",
  chatOnly: "チャットのみ可",
};

// メンテナンス予告・強制退出機能(2026-09追加)。app_settings
// (id='default')の maintenance_* 列に対応する。マスター画面「お知らせ」
// タブ内「メンテナンス」タブで設定し、ロビー画面(入室ボタン)・
// バーチャル空間で共通して使う判定ロジックをここにまとめる。
export type MaintenanceSettings = {
  enabled: boolean;
  startsAt: string | null; // ISO文字列
  endsAt: string | null; // ISO文字列
};

// 予告表示・入室ボタン無効化の対象となる「有効なメンテナンス設定」かどうか。
// enabledがtrueでも開始/終了日時が未設定なら無効として扱う。
function hasValidWindow(
  m: MaintenanceSettings,
): m is MaintenanceSettings & { startsAt: string; endsAt: string } {
  return m.enabled && !!m.startsAt && !!m.endsAt;
}

// 「予告」段階(開始前)かどうか。予告バナーの表示に使う。
export function isMaintenanceScheduled(
  m: MaintenanceSettings,
  nowMs: number = Date.now(),
): boolean {
  return hasValidWindow(m) && nowMs < new Date(m.startsAt).getTime();
}

// 期間内(実施中)かどうか。入室ボタンの無効化・強制退出・管理画面の
// アクセス制限に使う。終了時刻を過ぎると自動的にfalseになるため、
// バッチ処理でmaintenance_enabledを書き戻す必要が無い
// (2026-09報告: 期間終了後は自動的にチェックボックスをオフに見せたい、
// という要望をこの判定だけで満たす)。
export function isMaintenanceActive(
  m: MaintenanceSettings,
  nowMs: number = Date.now(),
): boolean {
  return (
    hasValidWindow(m) &&
    nowMs >= new Date(m.startsAt).getTime() &&
    nowMs <= new Date(m.endsAt).getTime()
  );
}

// マスター画面の見出し等で使う「YYYY/M/D H:MM」形式のフォーマット
// (formatDate系は日付のみのものが既にあるため、時刻付き専用として分ける)。
export function formatMaintenanceDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const h = d.getHours();
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${h}:${min}`;
}

// public/avatar 内の選択可能なアバター画像一覧。
// 拡張子なしのパス(例: "/avatar/goo")は「向きごとの画像を持つフォルダ」を
// 表し、front/back/left/right.webpを向きに応じて出し分ける
// (getAvatarSpritePath参照)。拡張子ありのパスは従来通り1枚絵のアバター。
export const AVATAR_IMAGES = [
  "/avatar/goo",
  "/avatar/goo_blue",
  "/avatar/goo_yewllow",
  "/avatar/gorira",
  "/avatar/tora",
  "/avatar/usagi",
  "/avatar/ahiru",
  "/avatar/harinezumi",
  "/avatar/hiyoko",
  "/avatar/inko",
  "/avatar/inu",
  "/avatar/inu_burudo",
  "/avatar/inu_shiberian",
  "/avatar/kangaru",
  "/avatar/kirin",
  "/avatar/kitsune",
  "/avatar/koara",
  "/avatar/lion",
  "/avatar/monky",
  "/avatar/neko",
  "/avatar/onna",
  "/avatar/oowashi",
  "/avatar/otoko",
  "/avatar/panda",
  "/avatar/pengin",
  "/avatar/ressa_panda",
  "/avatar/sai",
  "/avatar/shimaenaga",
  "/avatar/shimauma",
  "/avatar/zou",
];

// 向き(dir)ごとのファイル名
const AVATAR_DIR_FILENAMES: Record<PlayerState["dir"], string> = {
  up: "back",
  down: "front",
  left: "left",
  right: "right",
};

// public/car 内の選択可能な車画像一覧。アバターと同じく、拡張子なしの
// パスは向きごとの画像(front/back/left/right)を持つフォルダを表す。
// アバターと違いファイル形式は.png(public/car/car1配下を参照)。
export const CAR_IMAGES = ["/car/car1", "/car/car2"];

// 車に乗っている間の移動速度倍率(shift+xで表示中のみ適用)。車種ごとに
// 倍率が異なるため、車のパスをキーにしたテーブルで持つ。一覧に無い車
// (未知の値)はデフォルト値にフォールバックする。
const CAR_MOVE_SPEED_MULTIPLIERS: Record<string, number> = {
  "/car/car1": 1.5,
  "/car/car2": 2.5,
};
const DEFAULT_CAR_MOVE_SPEED_MULTIPLIER = 1.5;

export function getCarMoveSpeedMultiplier(carImage: string): number {
  return (
    CAR_MOVE_SPEED_MULTIPLIERS[carImage] ?? DEFAULT_CAR_MOVE_SPEED_MULTIPLIER
  );
}

// アバター選択一覧やプレビューで使う「代表画像」。フォルダ形式ならfront.webp、
// 1枚絵ならそのままの画像を返す。
export function getAvatarThumbnail(avatarImage: string): string {
  return isAvatarFolder(avatarImage)
    ? `${avatarImage}/front.webp`
    : avatarImage;
}

// avatarImageが拡張子を持たない場合、向きごとの画像を持つフォルダとみなす。
function isAvatarFolder(avatarImage: string): boolean {
  return !/\.[a-zA-Z0-9]+$/.test(avatarImage);
}

// 移動方向(dir)に応じたアバター画像のパスを返す。フォルダ形式でない
// (=1枚絵の)アバターは向きが変わっても常に同じ画像を返す。
export function getAvatarSpritePath(
  avatarImage: string,
  dir: PlayerState["dir"],
): string {
  if (!isAvatarFolder(avatarImage)) return avatarImage;
  return `${avatarImage}/${AVATAR_DIR_FILENAMES[dir]}.webp`;
}

// avatarModeをそのまま返すだけの判定(2026-10: 以前はavatarImageが空の
// 場合にスプライト表示へフォールバックしていたが、アイコンモードで画像が
// 未設定の間は丸枠に表示名の先頭1文字を表示する仕様に変更したため、
// avatarImageの有無を問わずavatarModeの値だけで判定してよくなった)。
// Avatar.tsx・設定画面の両方から参照する単一の判定ロジック。
export function getAvatarDisplayMode(
  player: Pick<PlayerState, "avatarMode" | "avatarImage">,
): AvatarMode {
  return player.avatarMode === "icon" ? "icon" : "avatar";
}

// 車選択一覧のプレビューに使う代表画像(front.png)。
export function getCarThumbnail(carImage: string): string {
  return `${carImage}/front.png`;
}

// 移動方向(dir)に応じた車画像のパスを返す(アバターと同じ向きの画像を
// 使い、常にアバターと同じ方を向かせる)。
export function getCarSpritePath(
  carImage: string,
  dir: PlayerState["dir"],
): string {
  return `${carImage}/${AVATAR_DIR_FILENAMES[dir]}.png`;
}

// ルーム(バーチャル空間)。Supabaseのroomsテーブルの行に対応する
// (roomsテーブルはaccount単位で複数持てる)。
export type Room = {
  id: string;
  accountId: string;
  templateId: string | null;
  name: string;
  previewImage: string;
};

// マスター画面「アカウント」タブに表示する、契約(アカウント)の要約情報。
export type AccountSummary = {
  id: string;
  name: string;
  plan: PlanId;
  ownerEmail: string;
  // 契約を作った時点でラウンドロビンで自動割り当てられたサーバー
  // (参考表示のみ、②-b導入後は振り分けに使われない。
  // lib/accountProvisioning.ts参照)。
  livekitServerId: string | null;
  // マスターが手動で固定した割り当て(②-b段階①、accounts.livekit_server_pin)。
  // nullなら固定指定なし(段階②導入後は自動で振り分けられる)。
  livekitServerPin: string | null;
  createdAt: string;
};

// マスター画面「お知らせ」タブに表示するお知らせ項目。将来的に一般管理者
// (role='admin')の管理画面にも同じ内容を閲覧専用で表示する予定
// (announcementsテーブルのRLSは既にそれを見据えた設計)。
export type Announcement = {
  id: string;
  title: string;
  body: string;
  // 会議室のお知らせモーダル(管理者ロール)を英語表示中だけ使う任意の
  // 英語版(2026-10追加)。マスターが入力した場合のみ入っており、
  // 無ければtitle/bodyにフォールバックする。
  titleEn?: string | null;
  bodyEn?: string | null;
  publishedAt: string;
};

// 設定(歯車)メニューの「不具合報告」から、ログイン中の全ユーザーが
// 送信できる不具合報告。マスター画面でのみ閲覧・既読管理する(2026-10)。
export const BUG_REPORT_CATEGORIES = [
  "会議(音声・映像)",
  "画面共有",
  "文字起こし",
  "録画・録音",
  "ログイン",
  "その他",
] as const;

export const BUG_REPORT_ISSUE_TYPES = [
  "動かない・止まる",
  "音声が途切れる",
  "文字起こしが間違う・抜ける",
  "表示がおかしい",
  "遅い・重い",
  "その他",
] as const;

export const BUG_REPORT_REPRODUCIBILITY = ["毎回", "ときどき", "1回だけ"] as const;

// マスター画面での対応状況。デフォルトは「未対応」。
export const BUG_REPORT_STATUSES = ["未対応", "完了", "対応不可"] as const;
export type BugReportStatus = (typeof BUG_REPORT_STATUSES)[number];

export type BugReport = {
  id: string;
  reporterName: string | null;
  category: string;
  issueType: string;
  description: string;
  occurredAt: string;
  reproducibility: string;
  reproSteps: string;
  status: BugReportStatus;
  createdAt: string;
};

// マップのひな形。Supabaseのtemplatesテーブルの行に対応する。
// マップ編集はマスターがテンプレートに対して行い、個々のルームは常に
// 紐づくテンプレートのレイアウトを参照する(ルーム自身は編集不可)。
export type MapTemplate = {
  id: string;
  name: string;
  backgroundImageUrl: string;
  // 設定されていればロビー・管理画面等のサムネイル表示にこちらを優先して
  // 使う(未設定=nullならbackgroundImageUrlを使う)。2026-10追加。
  thumbnailImageUrl: string | null;
  obstacles: Obstacle[];
  meetingZones: MeetingZone[];
  warpPoints: WarpPoint[];
  width: number;
  height: number;
  // 入室時のアバター初期位置(当たり判定ボックスの中心座標。障害物・
  // エリアの左上座標とは座標系が異なるので注意)。未設定ならマップ中心
  // にスポーンする。
  spawnPoint: { x: number; y: number } | null;
  // カメラ境界(2026-10追加、2026-12に複数個まで対応)。設定すると、カメラ
  // (画面の表示範囲)が、アバターがいる方の矩形の外側へは追従しなくなる
  // (そこから先はアバターだけが画面内を動く)。アバターがどの矩形にも
  // いない時・配列が空の時は従来通り背景画像の端が境界になる。重なって
  // いる場合は配列の先頭(番号の小さい方)を使う。衝突判定は持たない(壁とは
  // 別物、カメラ専用)。
  cameraBoundaries: Rect[];
  // マップに配置できる装飾オブジェクト(2026-09追加)。登録済み画像の
  // ライブラリ(objectLibrary)と、実際にマップへ配置したインスタンス
  // (placedObjects)は別物。詳細はPlacedObject/TemplateObjectImageの
  // コメント参照。
  objectLibrary: TemplateObjectImage[];
  placedObjects: PlacedObject[];
  // ロゴ区画(2026-11追加)。logoZonesはマップ上の区画の一覧(壁と同形式、
  // 最大MAX_LOGO_ZONES個)、defaultLogoImageUrlはテンプレート標準のロゴ
  // 画像(未設定=nullなら、全区画とも何も表示しない)。全区画が同じ
  // defaultLogoImageUrlを表示する(区画ごとに別の画像は持たない)。
  logoZones: LogoZone[];
  defaultLogoImageUrl: string | null;
};

// 「オブジェクト登録」で登録した透過PNG画像のライブラリ(テンプレートごと)。
// マップ上への配置はこれとは別のPlacedObjectで、同じimageUrlを何度でも
// 挿入できる(=1枚の画像から複数のインスタンスを作れる)。ライブラリから
// 削除しても、既にマップへ配置済みのPlacedObjectはそれぞれ自分自身の
// imageUrlを持っているため影響を受けない(Storage上の実ファイルも
// 削除しない。既に配置済みのインスタンスの表示を壊さないため)。
export type TemplateObjectImage = { id: string; imageUrl: string };

// マップに配置した装飾オブジェクトのインスタンス。壁(Obstacle)と違い、
// 実際に画像として表示され、当たり判定は持たない(アバターは自由に
// 通り抜けられる)。バーチャル空間内での重なり順は、背景画像 < アバター
// < オブジェクト(常に最前面)に固定する(AvatarSpace.tsx参照)。
export type PlacedObject = Rect & {
  id: string;
  imageUrl: string;
  rotation?: number;
};

// 契約単位の組織。Supabaseのaccountsテーブルの行に対応する。
export type Account = {
  id: string;
  name: string;
  plan: PlanId;
  trialEndsAt: string | null;
  ownerUserId: string;
  inviteToken: string;
};

// 2026-11-29:データベースの CHECK から 'guest' を消したのに合わせた。
export type ProfileRole = "admin";

export type PlanId = "free" | "light" | "standard" | "pro";

// 各プランの上限(ルーム数、ルームごとの同時接続人数、画面共有・ビデオ通話・
// 音声通話の1日あたり利用可能時間)と表示用ラベル。
// screenShareDailyMinutes/videoCallDailyMinutes/voiceCallDailyMinutesは
// nullで「無制限」を表す(無制限プランでは日次カウント自体を行わない)。
// ルームは全プラン共通でテンプレートのみ(オリジナル作成機能自体が
// 未実装のため、2026-09にプラン間の差として表示する項目自体を廃止)。
// 料金・上限はサービス側の固定値のためDBではなくここで管理する。
export const PLANS: Record<
  PlanId,
  {
    label: string;
    subLabel: string;
    priceLabel: string;
    priceYen: number; // 概算のサブスク合計金額集計に使う(Stripe連携後は実額に置き換える)
    maxRooms: number;
    maxPeoplePerRoom: number;
    screenShareDailyMinutes: number | null; // 1人1日あたりの画面共有可能時間(分)。毎日4:00にリセット。nullは無制限
    videoCallDailyMinutes: number | null; // 1人1日あたりのビデオ通話可能時間(分)。毎日4:00にリセット。nullは無制限
    voiceCallDailyMinutes: number | null; // 1人1日あたりの音声通話可能時間(分)。毎日4:00にリセット。nullは無制限
    historyRetentionLabel: string; // チャット・画像履歴の保管期間(表示用)。実際の削除判定は
    // supabase/consolidated_setup.sqlのget_expired_chat_message_ids()に同じ期間をハードコードしている
    // (DBはこの表示値を読まない。他の上限値と同じくコード側を唯一の情報源とする方針のため)
    recordingEnabled: boolean; // 会議室の画面録画・自動文字起こし機能が使えるか(Freeのみfalse)
    dailyImageBytesLimit: number; // 1人1日あたりのチャット画像送信量(圧縮後の本文画像+サムネイル合計、バイト)。毎日4:00にリセット
    roomLogoEnabled: boolean; // ②-2(2026-11追加)。ロビーでルームごとのロゴ画像に差し替えられるか(standard・proのみtrue)
  }
> = {
  free: {
    label: "Free",
    subLabel:
      "（ミーティングルーム1つ　人数上限：5名／画面共有・ビデオ通話：1日5分まで／音声通話：無制限）",
    priceLabel: "0円/月",
    priceYen: 0,
    maxRooms: 1,
    maxPeoplePerRoom: 5,
    screenShareDailyMinutes: 5,
    videoCallDailyMinutes: 5,
    voiceCallDailyMinutes: null,
    historyRetentionLabel: "7日",
    recordingEnabled: false,
    dailyImageBytesLimit: 3 * 1024 * 1024,
    roomLogoEnabled: false,
  },
  light: {
    label: "Light",
    subLabel:
      "（ミーティングルーム1つ　人数上限：10名／画面共有・ビデオ通話：1日45分まで／音声通話：無制限）",
    priceLabel: "2,980円/月",
    priceYen: 2980,
    maxRooms: 1,
    maxPeoplePerRoom: 10,
    screenShareDailyMinutes: 45,
    videoCallDailyMinutes: 45,
    voiceCallDailyMinutes: null,
    historyRetentionLabel: "1ヶ月",
    recordingEnabled: true,
    dailyImageBytesLimit: 10 * 1024 * 1024,
    roomLogoEnabled: false,
  },
  standard: {
    label: "Standard",
    subLabel:
      "（ミーティングルーム1つ　人数上限：20名／画面共有・ビデオ通話：1日120分まで／音声通話：無制限）",
    priceLabel: "5,980円/月",
    priceYen: 5980,
    maxRooms: 1,
    maxPeoplePerRoom: 20,
    screenShareDailyMinutes: 120,
    videoCallDailyMinutes: 120,
    voiceCallDailyMinutes: null,
    historyRetentionLabel: "1ヶ月",
    recordingEnabled: true,
    dailyImageBytesLimit: 10 * 1024 * 1024,
    roomLogoEnabled: true,
  },
  pro: {
    label: "Pro",
    subLabel:
      "（ミーティングルーム1つ　人数上限：50名／画面共有・ビデオ通話・音声通話：無制限）",
    priceLabel: "19,800円/月",
    priceYen: 19800,
    maxRooms: 1,
    maxPeoplePerRoom: 50,
    screenShareDailyMinutes: null,
    videoCallDailyMinutes: null,
    voiceCallDailyMinutes: null,
    historyRetentionLabel: "3ヶ月",
    recordingEnabled: true,
    dailyImageBytesLimit: 20 * 1024 * 1024,
    roomLogoEnabled: true,
  },
};

// 「1人/1日◯分」/「無制限」の表示テキストをPLANSの値から生成する
// (プラン選択画面・契約情報画面の両方でこの関数を使い、表示ロジックの
// 重複を避ける)。
export function formatPlanDailyLimit(minutes: number | null): string {
  return minutes === null ? "無制限" : `1人/1日${minutes}分`;
}


// 無料トライアル(standardプラン相当・カード登録不要)の期間。ルームを
// 作成した日から数える(app/plan/actions.ts参照)。
export const TRIAL_DAYS = 14;

// チャットへの画像添付、1日あたりのアップロード上限枚数(全プラン共通)。
export const DAILY_IMAGE_UPLOAD_LIMIT = 30;

// チャット画像添付の制約(サーバー側compress-image route・クライアント側
// バリデーションの両方で参照する単一の情報源)。
// 15MB: iPhoneの高解像度写真(HEIC/JPEG書き出し)を実用上ほぼカバーできる
// 目安として設定。サーバー側の圧縮(sharp)は元ファイルサイズに対して
// 十分高速(23MBのノイズ画像でも約0.4秒)なため、この程度の引き上げでは
// 処理負荷上の懸念はない。生画像はブラウザから直接Supabase Storageへ
// アップロードするため(Vercelサーバーレス関数のボディサイズ上限は
// 経由しない)、Vercel側の制約も受けない。
export const CHAT_IMAGE_MAX_BYTES = 15 * 1024 * 1024; // 15MB
export const CHAT_IMAGE_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

// プロフィールアイコン(設定の「アイコン」選択時にアップロードする正方形
// 画像)の制約。アバタースプライトと違い、ユーザーごとに1枚だけ
// Supabase Storageのuser-iconsバケットに保存され、再アップロードすると
// 同じパス("{userId}/icon.webp")へ上書きされる(履歴は残さない)。
// アップロード前にブラウザのCanvasでUSER_ICON_MAX_DIMENSION四方まで
// 縮小してからアップロードするため、テンプレート背景画像と同じく
// サーバー側の圧縮処理(sharp)は持たない。
export const USER_ICON_MAX_DIMENSION = 512; // Canvasで縮小する際の最大辺(px)
export const USER_ICON_DISPLAY_SIZE = 40; // アバター空間内での表示サイズ(px、固定・仕様指定値)
export const USER_ICON_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const USER_ICON_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB(アップロード前の元画像の上限)

// タブ切替・アプリのバックグラウンド化が続いた際、ルームから自動退室
// させるまでの秒数(永遠入室状態を防ぐため)。将来的に見直す可能性が
// あるため定数として切り出している。
// PC: マイク・ビデオ通話・画面共有のいずれもOFFの場合のみ対象。タブ
// 非アクティブでもすぐには退出させず、8時間の猶予を持たせる(ログイン
// 状態は維持したままルームから退室するだけ。アカウントのログアウトは
// しない)。
export const DESKTOP_AUTO_LOGOUT_SECONDS = 8 * 60 * 60;
// PC: タブ非アクティブが続いた際、在席ステータスを「離席中」に自動で
// 切り替えるまでの猶予秒数(退室させるDESKTOP_AUTO_LOGOUT_SECONDSとは
// 別の、より短い閾値)。以前は非アクティブになった瞬間に即座に離席中へ
// 切り替えていたが、少し席を外しただけで離席中表示になってしまうのを
// 避けるため、この秒数だけ猶予を持たせるようにした。
export const DESKTOP_AUTO_AWAY_SECONDS = 10 * 60;
// スマホ: 画面オフ・アプリ切替はブラウザ側の仕様上区別できないため、
// どちらも同じ「非表示」として扱う。通話中かどうかに関わらず強制的に
// マイク・ビデオをOFFにしたうえで、10分の猶予後にルームから退室させる
// (2026-09報告によりPCと同じ「退室のみ・ログアウトはしない」挙動に変更。
// 以前はアカウントごとログアウトしていたが、その仕様は廃止した)。
// ブラウザ自体を閉じた場合は別途pagehideイベントで即座に退室させる
// (AvatarSpace.tsx参照。iOS Safariでは発火が保証されない場合がある)。
export const MOBILE_AUTO_LOGOUT_SECONDS = 10 * 60;

export const MAP_WIDTH = 1900;
export const MAP_HEIGHT = 1900;
export const AVATAR_RADIUS = 8.5; // アバターの表示サイズ計算に使う半径(17px×17px表示。当たり判定には使わない)
export const AVATAR_HITBOX_WIDTH = 30; // 当たり判定の幅(px)
export const AVATAR_HITBOX_HEIGHT = 15; // 当たり判定の高さ(px)
export const CAR_HITBOX_HEIGHT = 10; // 車表示中(shift+x)の当たり判定の高さ(px)。幅はAVATAR_HITBOX_WIDTHのまま変えない。
export const MOVE_SPEED = 220; // px / sec
export const MESSAGE_MAX_LENGTH = 20; // 吹き出しの最大文字数
// 2026-11-29:表示名の上限。数え方は MESSAGE_MAX_LENGTH と同じ .slice()(UTF-16)。
// データベースの char_length(文字数)より厳しめになるので、データベースに
// 上限を足しても必ず通る
export const DISPLAY_NAME_MAX_LENGTH = 20;
export const PROXIMITY_RADIUS = 98; // 近くにいる人だけ会話できる距離(近接ボイスチャット用。E-5で+20px拡大、2026-08-24でさらに+10px拡大)

export type Rect = { x: number; y: number; width: number; height: number };

// カメラ境界(2026-10追加、2026-12に複数個まで対応)。1テンプレートに置ける
// 境界の上限。
export const MAX_CAMERA_BOUNDARIES = 5;

// camera_boundary(jsonb)の読み込み用。古い形(null・1つの{x,y,width,height}
// オブジェクト)と新しい形(Rectの配列)のどちらも受け付け、Rect[]に揃える。
// 配列の場合は、形が正しい要素だけをMAX_CAMERA_BOUNDARIES個まで残す。
export function parseCameraBoundaries(raw: unknown): Rect[] {
  const isValidRect = (r: unknown): r is Rect =>
    typeof r === "object" &&
    r !== null &&
    typeof (r as Partial<Rect>).x === "number" &&
    typeof (r as Partial<Rect>).y === "number" &&
    typeof (r as Partial<Rect>).width === "number" &&
    typeof (r as Partial<Rect>).height === "number";

  if (raw == null) return [];
  const toRect = (r: Rect): Rect => ({
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
  });
  if (Array.isArray(raw)) {
    return raw
      .filter(isValidRect)
      .slice(0, MAX_CAMERA_BOUNDARIES)
      .map(toRect);
  }
  return isValidRect(raw) ? [toRect(raw)] : [];
}

// マップ上の障害物(机・観葉植物・棚など)。歩いて通り抜けられないようにする。
// rotation: 中心を軸にした回転角度(度数法、時計回り)。未設定/0は回転なし
// (既存データにはこのキーが無いが、読み出し側で ?? 0 として扱うため
// マイグレーション不要)。
export type Obstacle = Rect & { id: string; label: string; rotation?: number };

// ロゴ区画(2026-11追加)。テンプレートのマップ上に複数置ける四角い区画で、
// 全区画が同じロゴ(templates.default_logo_image_url)を表示する。壁
// (Obstacle)と違い当たり判定は持たず、回転も無い(壁より単純なRect+idのみ)。
export type LogoZone = Rect & { id: string };
export const MAX_LOGO_ZONES = 20; // 1テンプレートに置ける区画の上限

// ミーティングエリア(複数設置可能。同じエリアIDにいる人同士だけ自動で音声接続される)。
// kind: "meeting"(デフォルト、省略時もこれと同じ扱い)はバーチャル空間内でも
// 枠・背景色・ラベルが見える通常のミーティングエリア。"conference"(会議室)は
// 機能(同エリア内での自動音声接続)は全く同じだが、バーチャル空間内では
// 背景透明・枠なし・ラベル非表示にして、見た目には存在が分からない
// エリアとして使う(テンプレート編集画面でだけ薄緑色+「会議室」と表示される)。
// "announcement"(全体アナウンスエリア)は同エリア内の自動音声接続に加えて、
// このエリア内でマイクONの人の音声だけを、距離・エリアに関わらずルーム内
// 全員に一方的に届ける(詳細はAvatarSpace.tsxのaudioEligiblePeerIds参照)。
// "work"(作業エリア)は音声通話・ビデオ通話・画面共有のいずれも利用不可
// (エリア内では強制的にOFFになり、ONにもできない)にするための専用エリア。
export type MeetingZone = Rect & {
  id: string;
  label: string;
  kind?: "meeting" | "conference" | "announcement" | "work";
};

// ワープポイント(2026-09)。同じchannel("A"/"B"/"C")の2点が1ペアになり、
// 片方の円にアバターが入ったらもう片方の円の座標へ瞬間移動する
// (双方向)。x,yは円の中心座標(Obstacle/MeetingZoneが左上基準なのとは
// 座標系が異なるので注意)。channelごとに最大1ペア(2点)まで。
// label: 丸ごとに個別に付けられる任意の名前(未設定なら空扱い)。ワープの
// 外側(上部)に表示する。同じchannelの2つの丸それぞれに別の名前を
// 付けられるようにするためのもの(channel自体はA/B/C固定でペア判定用)。
export type WarpPoint = { id: string; channel: "A" | "B" | "C" | "D"; x: number; y: number; label?: string };
export const WARP_CHANNELS = ["A", "B", "C", "D"] as const;
export const WARP_POINT_RADIUS = 24; // 円の表示半径・当たり判定半径(px)。元は36pxで、2/3に縮小した

export const NEW_ITEM_SIZE = 100; // 新規追加時のデフォルトサイズ
export const MIN_ITEM_SIZE = 40; // これより小さくはできない
// 障害物(壁)は幅・高さともに、これまでの最小値からさらに半分の細さ
// まで許容する(幅: 20→10、高さ: 40→20→10)。自由回転に対応したことで、
// 細く絞った壁を回転させれば見た目上は高さが細い壁にもなるため、幅・
// 高さどちらの最小値も一緒に縮小できるようにしている。
export const MIN_OBSTACLE_WIDTH = 10;
export const MIN_OBSTACLE_HEIGHT = 10;
// 装飾オブジェクト(オブジェクト登録で配置した画像)は、通常の最小サイズ
// (MIN_ITEM_SIZE)からさらに半分まで小さくリサイズできるようにする
// (2026-11報告、小さい装飾を置きたいという要望)。
export const MIN_PLACED_OBJECT_SIZE = MIN_ITEM_SIZE / 2;

export const DEFAULT_OBSTACLES: Obstacle[] = [
  {
    id: "obstacle-1",
    x: 700,
    y: 260,
    width: 140,
    height: 60,
    label: "🪑 デスク",
  },
  { id: "obstacle-2", x: 950, y: 480, width: 60, height: 60, label: "🪴" },
  { id: "obstacle-3", x: 480, y: 620, width: 160, height: 40, label: "📚 棚" },
  {
    id: "obstacle-4",
    x: 1100,
    y: 200,
    width: 100,
    height: 50,
    label: "🪑 デスク",
  },
];

export const DEFAULT_MEETING_ZONES: MeetingZone[] = [
  {
    id: "meeting-default",
    x: 120,
    y: 120,
    width: 320,
    height: 220,
    label: "ミーティングエリア",
  },
];

export function randomItemId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

// 座標(x, y)がどのミーティングエリアに含まれているかを判定し、そのIDを返す(なければnull)
export function findMeetingZoneId(
  x: number,
  y: number,
  zones: MeetingZone[],
): string | null {
  const zone = zones.find(
    (z) => x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height,
  );
  return zone ? zone.id : null;
}

// 既に所属しているとみなしているゾーンについて、境界のmargin分外側まで
// 含めて判定する(findMeetingZoneIdの厳密な境界だけで毎フレーム判定すると、
// 境界線上のジッターでin/outが入れ替わり続けるケースのヒステリシス用)。
export function isPointInZoneWithMargin(
  x: number,
  y: number,
  zone: MeetingZone,
  margin: number,
): boolean {
  return (
    x >= zone.x - margin &&
    x <= zone.x + zone.width + margin &&
    y >= zone.y - margin &&
    y <= zone.y + zone.height + margin
  );
}

// 円(アバター)と矩形(障害物・エリア)が重なっているかを判定する
export function circleIntersectsRect(
  cx: number,
  cy: number,
  radius: number,
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  const closestX = Math.max(rect.x, Math.min(cx, rect.x + rect.width));
  const closestY = Math.max(rect.y, Math.min(cy, rect.y + rect.height));
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < radius * radius;
}

// 矩形(アバターの当たり判定)と矩形(障害物・エリア)が重なっているかを判定する。
// cx, cyは矩形の中心座標、halfWidth/halfHeightはその半分のサイズ。
export function rectIntersectsRect(
  cx: number,
  cy: number,
  halfWidth: number,
  halfHeight: number,
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  const left = cx - halfWidth;
  const right = cx + halfWidth;
  const top = cy - halfHeight;
  const bottom = cy + halfHeight;
  return (
    left < rect.x + rect.width &&
    right > rect.x &&
    top < rect.y + rect.height &&
    bottom > rect.y
  );
}

// 矩形(アバターの当たり判定)と障害物(壁)が重なっているかを判定する。
// 壁が回転している場合はSAT(分離軸定理)で厳密な矩形×矩形判定を行う
// (アバターの当たり判定自体も矩形のため、壁を逆回転させてアバターの
// 中心点だけをAABB判定する近似だと、壁の角付近でアバター側の矩形の
// 傾きを無視してしまいすり抜け/引っかかりが起きうる。壁の枚数は多くても
// 数百枚程度を想定しており、三角関数・内積を数回追加する程度のコストは
// 無視できる)。回転なし(未設定/0)の場合は既存のrectIntersectsRectに
// 委譲し、非回転の壁の挙動を完全に維持する。
export function rectIntersectsObstacle(
  cx: number,
  cy: number,
  halfWidth: number,
  halfHeight: number,
  obstacle: Obstacle,
): boolean {
  const rotation = obstacle.rotation ?? 0;

  if (rotation === 0) {
    return rectIntersectsRect(cx, cy, halfWidth, halfHeight, obstacle);
  }

  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const obstacleCenterX = obstacle.x + obstacle.width / 2;
  const obstacleCenterY = obstacle.y + obstacle.height / 2;
  const obstacleHalfWidth = obstacle.width / 2;
  const obstacleHalfHeight = obstacle.height / 2;

  const dx = obstacleCenterX - cx;
  const dy = obstacleCenterY - cy;

  // 判定軸4本: アバター側(X軸・Y軸)、壁側(回転後のローカルX軸・Y軸)
  const axes = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: cos, y: sin },
    { x: -sin, y: cos },
  ];

  return axes.every((axis) => {
    const centerDistance = Math.abs(dx * axis.x + dy * axis.y);
    const avatarExtent =
      halfWidth * Math.abs(axis.x) + halfHeight * Math.abs(axis.y);
    const obstacleExtent =
      obstacleHalfWidth * Math.abs(cos * axis.x + sin * axis.y) +
      obstacleHalfHeight * Math.abs(-sin * axis.x + cos * axis.y);
    return centerDistance <= avatarExtent + obstacleExtent;
  });
}

// 指定した位置(x, y)が障害物と重なっていた場合、その障害物の上端のすぐ上へ押し出した位置を返す。
// 重なっていなければそのままの位置を返す。
export function resolveSpawnPosition(
  x: number,
  y: number,
  obstaclesList: Obstacle[],
  halfWidth: number = AVATAR_HITBOX_WIDTH / 2,
  halfHeight: number = AVATAR_HITBOX_HEIGHT / 2,
): { x: number; y: number } {
  const hit = obstaclesList.find((o) =>
    rectIntersectsObstacle(x, y, halfWidth, halfHeight, o),
  );
  if (!hit) return { x, y };
  const adjustedY = Math.max(hit.y - halfHeight, halfHeight);
  return { x, y: adjustedY };
}

// 移動(位置変更)時、幅・高さは変えずにマップの外へ出ないようx,yを制限する。
// mapWidth/mapHeightを省略した場合は既定のMAP_WIDTH/MAP_HEIGHTを使う
// (テンプレートごとにマップサイズを変えられるようにしたため引数化した)。
export function clampPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  mapWidth: number = MAP_WIDTH,
  mapHeight: number = MAP_HEIGHT,
): { x: number; y: number } {
  return {
    x: Math.min(Math.max(x, 0), Math.max(mapWidth - width, 0)),
    y: Math.min(Math.max(y, 0), Math.max(mapHeight - height, 0)),
  };
}

// リサイズ時、x,yは変えずに幅・高さがマップの外へはみ出さないよう、かつ最小サイズを下回らないよう制限する
// minWidth/minHeightを省略した場合はMIN_ITEM_SIZE(通常の最小サイズ)を使う
// (障害物だけ細い壁を作れるようMIN_OBSTACLE_WIDTHを渡せるようにするため引数化した)。
export function clampSize(
  x: number,
  y: number,
  width: number,
  height: number,
  mapWidth: number = MAP_WIDTH,
  mapHeight: number = MAP_HEIGHT,
  minWidth: number = MIN_ITEM_SIZE,
  minHeight: number = MIN_ITEM_SIZE,
): { width: number; height: number } {
  const maxWidth = Math.max(mapWidth - x, minWidth);
  const maxHeight = Math.max(mapHeight - y, minHeight);
  return {
    width: Math.min(Math.max(width, minWidth), maxWidth),
    height: Math.min(Math.max(height, minHeight), maxHeight),
  };
}

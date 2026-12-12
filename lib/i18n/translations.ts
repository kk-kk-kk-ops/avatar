// 最小限のi18n基盤(2026-10 導入)。今のところログイン画面・招待画面のみが
// 対象で、アプリ本体(AvatarSpace.tsx等)はまだ日本語固定のまま。対象範囲を
// 広げる際はここに辞書を追加していく。

export type Locale = "ja" | "en";

export const LOCALE_COOKIE_NAME = "globy_locale";

const ja: Record<string, string> = {
  "common.or": "または",
  "common.processing": "処理中...",
  "common.networkError":
    "ネットワークエラーが発生しました。通信環境をご確認ください。",
  "common.footerTerms": "利用規約",
  "common.footerPrivacy": "プライバシーポリシー",
  "common.footerTokushoho": "特定商取引法に基づく表記",

  "login.tabLogin": "ログイン",
  "login.tabSignup": "新規登録",
  "login.pleaseLogin": "ログインしてください",
  "login.invitedBy": "{name}さんからの招待",
  "login.joinAsGuest": "招待されたルームにゲストとして参加します",
  "login.codeSentTo":
    "{email} 宛に確認コードを送信しました。メールに記載の確認コードを入力してください。",
  "login.resetPasswordTitle": "パスワード再設定",
  "login.setNewPasswordTitle": "新しいパスワードを設定",
  "login.displayNamePlaceholder": "表示名(任意)",
  "login.emailPlaceholder": "メールアドレス",
  "login.passwordPlaceholder": "パスワード",
  "login.passwordConfirmPlaceholder": "パスワード(確認用)",
  "login.codePlaceholder": "確認コード",
  "login.newPasswordPlaceholder": "新しいパスワード",
  "login.newPasswordConfirmPlaceholder": "新しいパスワード(確認用)",
  "login.submitSignup": "登録する",
  "login.submitVerify": "確認する",
  "login.submitSend": "送信する",
  "login.submitUpdate": "更新する",
  "login.forgotPassword": "パスワードをお忘れですか?",
  "login.resendCode": "コードが届かない場合は再送信",
  "login.backToLogin": "ログインに戻る",
  "login.logoAlt": "ロゴ",
  "login.agreeToTermsPrefix": "",
  "login.agreeToTermsAnd": "と",
  "login.agreeToTermsSuffix": "に同意する",
  "login.googleConsentPrefix": "続行すると",
  "login.googleConsentSuffix": "に同意したものとみなします。",

  "error.emailPasswordRequired": "メールアドレスとパスワードを入力してください。",
  "error.passwordTooShort": "パスワードは6文字以上で入力してください。",
  "error.passwordMismatch": "パスワードが一致しません。",
  "error.alreadyRegistered":
    "このメールアドレスは既に登録済みです。ログインをお試しいただくか、パスワードをお忘れの場合は再設定してください。",
  "error.signupFailed":
    "登録に失敗しました。入力内容をご確認のうえ、時間をおいて再度お試しください。",
  "error.codeRequired": "確認コードを入力してください。",
  "error.codeInvalid":
    "コードが正しくないか、有効期限が切れています。再送信してもう一度お試しください。",
  "error.resendFailed": "再送信に失敗しました。時間をおいて再度お試しください。",
  "success.codeResent": "確認コードを再送信しました。",
  "error.emailRequired": "メールアドレスを入力してください。",
  "error.sendFailed": "送信に失敗しました。時間をおいて再度お試しください。",
  "error.updateFailed": "更新に失敗しました。時間をおいて再度お試しください。",
  "success.passwordUpdated": "パスワードを更新しました。",
  "error.googleLoginFailed":
    "ログインの開始に失敗しました。時間をおいて再度お試しください。",
  "error.loginTooManyAttempts":
    "ログイン試行回数が多いため、しばらく時間をおいてから再度お試しください。",
  "error.loginInvalidCredentials": "メールアドレスまたはパスワードが正しくありません。",
  "error.captchaLoadFailed":
    "セキュリティ確認を読み込めませんでした。広告ブロッカーなどを確認してください。",
  "error.agreementRequired":
    "利用規約とプライバシーポリシーへの同意が必要です。",

  "google.connecting": "接続中...",
  "google.signIn": "Googleでログイン",

  "authError.cancelled": "ログインがキャンセルされました。",
  "authError.auth_failed": "ログインに失敗しました。もう一度お試しください。",
  "authError.session_expired":
    "セッションの有効期限が切れました。もう一度ログインしてください。",
  "authError.network":
    "ネットワークエラーが発生しました。通信環境をご確認のうえ、再度お試しください。",
  "authError.invalid_invite":
    "招待リンクが無効です。招待した管理者に再発行を依頼してください。",
  "authError.session_superseded":
    "別の場所でログインされたため、このセッションは終了しました。",
  "lobby.invalidInviteRejoined":
    "この招待リンクは無効です(再発行された可能性があります)。すでに参加しているルームには、通常どおり入れます。新しい招待リンクが必要な場合は、招待した管理者にお問い合わせください。",
  "lobby.billingCheckoutSuccess":
    "お支払いが完了しました。プランの反映には少し時間がかかることがあります。",
  "lobby.billingPortalReturned":
    "請求の画面から戻りました。変更した内容の反映には少し時間がかかることがあります。",
  "billing.backToRoom": "入室画面に戻る",

  "plan.createRoomTitle": "ルームを作成",
  "plan.createRoomDescription":
    "{days}日間、Standardプラン相当の機能を無料でお試しいただけます(クレジットカードの登録は不要です)。{nextDay}日目以降は無料プランに自動的に切り替わります。有料プランへのお申し込みは、ルームの作成後にいつでもできます。",
  "plan.createRoomButton": "ルームを作成して無料トライアルを始める",
  "plan.createRoomGenericError":
    "開始に失敗しました。時間をおいて再度お試しください。",

  "lang.buttonLabel": "言語/Language",
  "lang.japanese": "Japanese",
  "lang.english": "English",

  "lobby.noRoomYet": "ルームを準備できませんでした。お手数ですが、お問い合わせください。",
  // ユーザー要望(2026-11-25)。右の白い場所(カードの並び・ルーム0件の
  // 画面)の一番上に出す見出し・説明。
  "lobby.title": "ロビー",
  "lobby.subtitle": "入るルームを選んでください",
  "lobby.onlineCount": "{count}/{max}名",
  "lobby.maintenanceNotice": "【メンテナンスのお知らせ】",
  "lobby.maintenancePeriod": "期間:",
  "lobby.namePlaceholder": "例:みく",
  "lobby.maintenanceInProgress": "メンテナンス中",
  "lobby.checking": "確認中...",
  "lobby.enterRoom": "入室",
  // 段階E-5-1bの見直し(2026-11-25)。入室前の左サイドバーの見出し用
  // (メンバーのルームを選んでいる時、管理者名で表示する)。
  "lobby.roomOfOwner": "{name}のルーム",
  // ②-2(2026-11追加)。ロビーのロゴ差し替えのまとまり(自分のルームで
  // テンプレートに区画が1つ以上あれば表示。差し替え自体はstandard・pro
  // のみ、2026-11-26見直し)。
  "lobby.logoSectionTitle": "ルーム内ロゴ",
  "lobby.logoNone": "ロゴなし",
  "lobby.logoUploadButton": "変更",
  "lobby.logoUploading": "アップロード中...",
  "lobby.logoResetButton": "デフォルトに戻す",
  "lobby.logoChangeNotice":
    "ロゴの変更は、次にルームに入った時から反映されます",
  "lobby.logoPlanRestricted": "※スタンダード・プロプランのみ利用可能",
  "lobby.resetRoomLogoConfirm": "デフォルトのロゴに戻しますがよろしいですか?",

  "roomList.yourRoomBadge": "あなたのルーム",
  "roomList.createRoomButton": "ルームを作成する",
  "roomList.lastAccessed": "最終アクセス:{date}",
  "roomList.empty": "まだ参加しているルームがありません",
  "roomList.loadFailed":
    "ルームの一覧を取得できませんでした。もう一度お試しください。",
  // 段階E-5-2(2026-11-25)。「一覧から外す」(メンバーのカードのみ)。
  "roomList.moreOptionsAria": "その他の操作",
  "roomList.remove": "一覧から外す",
  "roomList.removeConfirmTitle": "このルームを一覧から外しますか?",
  "roomList.removeConfirmBody":
    "外すと、このルームは一覧に表示されなくなります。もう一度入るには、管理者から招待URLをもらう必要があります。",
  "roomList.removeButton": "外す",
  "roomList.removeFailed":
    "一覧から外せませんでした。もう一度お試しください。",

  "room.disabledInWorkArea": "作業エリア内では利用できません",
  "room.mic.onTitle": "マイク: ON(クリックでミュート)",
  "room.mic.offTitle": "マイク: OFF(クリックで解除)",
  "room.mic.turnOffAria": "マイクをオフにする",
  "room.mic.turnOnAria": "マイクをオンにする",
  "room.screenShare.activeTitle": "画面共有: 中(クリックで終了)",
  "room.screenShare.startTitle": "画面を共有する",
  "room.screenShare.stopAria": "画面共有を終了する",
  "room.screenShare.startAria": "画面共有を開始する",
  "room.videoCall.activeTitle": "ビデオ通話: 中(クリックで終了)",
  "room.videoCall.startTitle": "ビデオ通話を開始する",
  "room.videoCall.stopAria": "ビデオ通話を終了する",
  "room.videoCall.startAria": "ビデオ通話を開始する",
  "room.announcement.disabled": "作業エリア・会議室内では利用できません",
  "room.announcement.onTitle": "全体アナウンス: ON(クリックでOFF)",
  "room.announcement.offTitle": "全体アナウンス: OFF(クリックでON)",
  "room.announcement.turnOffAria": "全体アナウンスをオフにする",
  "room.announcement.turnOnAria": "全体アナウンスをオンにする",
  "room.record.disabledDefault": "現在この操作はできません",
  "room.record.stopTitle": "録画を停止する",
  "room.record.startTitle": "画面録画を開始する",
  "room.record.transcriptionWarning": "文字起こしが一時的に失敗しています",
  "room.telop.hide": "文字起こしテロップを非表示にする",
  "room.telop.show": "文字起こしテロップを表示する",
  "room.leave": "ルームから退出する",
  "room.avatarAlt": "アバター",
  "room.carAlt": "車",

  "bugReport.title": "不具合報告",
  "bugReport.close": "閉じる",
  "bugReport.thanksLine1": "ご報告ありがとうございます。",
  "bugReport.thanksLine2":
    "いただいた内容は開発チームで確認し、改善に役立てます。",
  "bugReport.fieldCategory": "どの機能でおきましたか?",
  "bugReport.fieldIssueType": "何が起きましたか?",
  "bugReport.fieldDescription": "詳しい内容",
  "bugReport.fieldOccurredAt": "いつ起きた?",
  "bugReport.fieldReproducibility": "再現する?",
  "bugReport.fieldReproSteps": "どうすれば起きますか?",
  "bugReport.selectPlaceholder": "選択してください",
  "bugReport.descriptionPlaceholder":
    "例:「ミュート解除直後に話すと、最初の言葉が抜ける」",
  "bugReport.reproStepsPlaceholder": "再現手順(わかる範囲で構いません)",
  "bugReport.cancel": "キャンセル",
  "bugReport.submit": "送信",
  "bugReport.submitting": "送信中...",
  "bugReport.errorSelectAll": "選択式の項目をすべて選んでください",
  "bugReport.errorDescriptionRequired": "詳しい内容を入力してください",
  "bugReport.errorSubmitFailed":
    "送信に失敗しました。時間をおいて再度お試しください。",

  "common.unknownError": "不明なエラー",
  "common.sendFailedRetry": "送信に失敗しました。時間をおいて再度お試しください。",
  "common.cancel": "キャンセル",
  "common.save": "保存する",
  "common.saving": "保存中...",
  "common.yes": "はい",
  "common.no": "いいえ",
  "common.loading": "Loading...",
  "common.edit": "編集",
  "common.delete": "削除",
  "common.copy": "コピー",
  "common.close": "閉じる",

  "chat.historyFetchFailed": "チャット履歴の取得に失敗しました。",
  "chat.historyFetchFailedWithReason":
    "チャット履歴の取得に失敗しました({reason})",
  "chat.groupHistoryFetchFailed": "グループチャット履歴の取得に失敗しました。",
  "chat.groupHistoryFetchFailedWithReason":
    "グループチャット履歴の取得に失敗しました({reason})",
  "chat.threadListFetchFailedWithReason":
    "チャット一覧の取得に失敗しました({reason})",
  "chat.imageUploadLimitReached": "1日アップロード上限{limit}枚までです",
  "chat.imageByteLimitReached": "本日の画像送信上限に達しました(毎日4:00(日本時間)にリセット)",
  "chat.imageUploadFailed": "画像のアップロードに失敗しました",
  "chat.imageUploadFailedRetry":
    "画像のアップロードに失敗しました。時間をおいて再度お試しください。",
  "chat.imageSaveFailed": "画像の保存に失敗しました",
  "chat.imageSaveFailedRetry": "画像の保存に失敗しました。時間をおいて再度お試しください。",
  "chat.editFailedRetry": "編集に失敗しました。時間をおいて再度お試しください。",
  "chat.deleteFailedRetry": "削除に失敗しました。時間をおいて再度お試しください。",
  "chat.reactionUpdateFailed": "リアクションの更新に失敗しました。",
  "chat.selectParticipantPrompt": "参加者を選んでチャットを開始してください",
  "chat.createGroupChat": "＋ グループチャット作成",
  "chat.leftUser": "退出したユーザー",
  "chat.closeChatAria": "チャットを閉じる",
  "chat.noMessagesYet": "まだメッセージはありません",
  "chat.unreadBadgeTitle": "未読メッセージがあります",
  "chat.imageLoadFailed": "読み込めません",
  "chat.tapToRetry": "タップで再試行",
  "chat.attachedImageAlt": "添付画像",
  "chat.editedLabel": "(編集済み) ",
  "chat.jumpToLatestAria": "最新メッセージへ移動",
  "chat.editing": "編集中",
  "chat.expandImageAria": "添付画像を拡大表示",
  "chat.removeAttachmentAria": "添付を取り消す",
  "chat.uploadingProgress": "アップロード中 ({index}/{total}) {percent}%",
  "chat.compressingProgress": "圧縮中… ({index}/{total})",
  "chat.attachImageTitle": "画像を添付",
  "chat.messagePlaceholder": "メッセージを入力",
  "chat.update": "更新",
  "chat.sending": "送信中...",
  "chat.send": "送信",
  "chat.everyoneOption": "全員",
  "chat.group": "グループ",
  "chat.selectionCopy": "選択範囲をコピー",
  "chat.partialCopy": "部分コピー",
  "chat.deleteConfirm": "このメッセージを削除します。よろしいですか?",
  "chat.imageSaving": "保存中...",
  "chat.saveImage": "画像を保存",
  "chat.imageLoading": "読み込み中...",

  "notifications.loading": "Loading...",
  "notifications.fetchFailedWithReason": "通知の取得に失敗しました({reason})",
  "notifications.none": "通知はありません",
  "notifications.mentionedByName": "{name}さんからメンションされました",
  "notifications.mentionedByNameEveryone": "{name}さんから全員宛てメンションされました",
  "notifications.groupChatLabel": "📝 個人チャット",

  "group.createModalTitle": "グループチャット作成",
  "group.participantsHint": "参加者(現在ルームに入室中の人のみ選べます)",
  "group.noOtherParticipants": "現在、他に入室中の参加者がいません。",
  "group.creating": "作成中...",
  "group.create": "作成",
  "group.renameMenuItem": "グループ名変更",
  "group.leaveMenuItem": "このチャットから退出",
  "group.renameModalTitle": "グループ名変更",
  "group.namePlaceholder": "グループ名",
  "group.leaveConfirmTitle": "このチャットから退出しますか?",
  "group.leaveConfirmBody":
    "自分の画面からは履歴が消え、以後の通知も届かなくなります。他のメンバーには退出したことが通知されます。",
  "group.leaving": "退出中...",
  "group.leave": "退出する",
  "group.alreadyExists": "選択メンバーとのチャットはすでに作成済です",
  "group.createFailedRetry": "作成に失敗しました。時間をおいて再度お試しください。",
  "group.renameFailedRetry": "変更に失敗しました。時間をおいて再度お試しください。",
  "group.leaveFailedRetry": "退出に失敗しました。時間をおいて再度お試しください。",
  "group.fallbackName": "グループ",

  "screenShare.disabledInWorkArea": "作業エリア内では画面共有を利用できません。",
  "screenShare.dailyLimitReached":
    "本日の画面共有可能時間の上限に達しています(4:00にリセットされます)。",
  "screenShare.unsupportedDevice":
    "この端末・ブラウザは画面共有に対応していません。PCのブラウザからお試しください。",
  "screenShare.notConnected": "音声サーバーに接続していません。少し待ってから再度お試しください。",
  "screenShare.trackUnavailable": "画面共有トラックを取得できませんでした",
  "screenShare.disconnected":
    "画面共有が切断されました。お手数ですが再度共有を開始してください。",
  "screenShare.dailyLimitReachedAutoStop":
    "本日の画面共有可能時間の上限に達したため、共有を終了しました。",
  "screenShare.yourPreviewAlt": "あなたの画面共有プレビュー",
  "screenShare.sharing": "共有中...",
  "screenShare.yourScreen": "あなたの画面",
  "screenShare.stopAria": "画面共有を終了",
  "screenShare.fullscreenAria": "{name}の画面を全画面表示",
  "screenShare.peerPreviewAlt": "{name}の画面共有プレビュー",
  "screenShare.joining": "入室中...",
  "screenShare.peerScreen": "{name}の画面",
  "screenShare.activeSharerBanner": "{name}が画面共有中",
  "screenShare.shrinkAria": "画面共有エリアを縮小",
  "screenShare.expandAria": "画面共有エリアを拡大",
  "screenShare.fullscreenButtonAria": "全画面表示",
  "screenShare.fullscreenButtonLabel": "全画面",
  "screenShare.shrinkFullscreenAria": "縮小",
  "screenShare.expandFullscreenAria": "拡大",
  "screenShare.closeFullscreenAria": "全画面表示を閉じる",

  "videoCall.disabledInWorkArea": "作業エリア内ではビデオ通話を利用できません。",
  "videoCall.dailyLimitReached":
    "本日のビデオ通話可能時間の上限に達しています(4:00にリセットされます)。",
  "videoCall.notConnected": "音声サーバーに接続していません。少し待ってから再度お試しください。",
  "videoCall.trackUnavailable": "カメラトラックを取得できませんでした",
  "videoCall.cameraUnavailable":
    "カメラを使用できませんでした。ブラウザのカメラ許可設定を確認してください。",
  "videoCall.dailyLimitReachedAutoStop":
    "本日のビデオ通話可能時間の上限に達したため、通話を終了しました。",
  "videoCall.you": "あなた",
  "videoCall.endAria": "ビデオ通話を終了",
  "videoCall.yourCamera": "あなたのカメラ",

  "mic.disabledInWorkArea": "作業エリア内では音声通話を利用できません。",
  "mic.dailyLimitReached":
    "本日の音声通話可能時間の上限に達しています(4:00にリセットされます)。",
  "mic.notConnected": "音声サーバーに接続していません。少し待ってから再度お試しください。",
  "mic.permissionDenied":
    "マイクを使用できませんでした。ブラウザのアドレスバー付近のマイク許可設定を確認してください。",
  "mic.disabledInWorkAreaShort": "作業エリア内では利用できません。",
  "mic.disabledInMeetingRoom": "会議室内では利用できません。",
  "mic.dailyLimitReachedAutoOff":
    "本日の音声通話可能時間の上限に達したため、マイクをオフにしました。",
  "mic.connectionFailed":
    "音声サーバーへの接続に失敗しました。しばらくしてから再度お試しください。",

  "recording.savingLocallyTitle": "録画・文字起こしをローカルに保存中です",
  "recording.savingProgress": "文字起こし保存中:{percent}%",
  "recording.remainingVoiceTitle": "音声通話の本日の残り利用可能時間(4:00にリセット)",
  "recording.remainingVoice": "残{time}",
  "recording.remainingScreenShareTitle": "画面共有の本日の残り利用可能時間(4:00にリセット)",
  "recording.remainingVideoCallTitle": "ビデオ通話の本日の残り利用可能時間(4:00にリセット)",
  "recording.meetingMode": "会議モード",
  "recording.lockAria": "施錠を解除する",
  "recording.unlockAria": "施錠する",
  "recording.planNotEligible": "現在のプランでは画面録画・文字起こしをご利用いただけません",
  "recording.browserUnsupported": "このブラウザでは画面録画を利用できません",
  "recording.stoppingInProgress": "停止処理中です(文字起こしの完了を待っています)",
  "recording.preparing": "文字起こしの準備中です…",
  "recording.ownerRecording": "{name}さんが録画中です",
  "recording.transcriptionLoadFailed":
    "文字起こしの読み込みに失敗しました(発言は保存されません)",
  "recording.modelPreparing": "文字起こしの準備中…{percent}%",
  "recording.closeMeetingViewAria": "会議画面を閉じる",
  "recording.startConfirmTitle": "画面録画を開始しますか?",
  "recording.startConfirmBodyLine1":
    "※停止後、録画開始者のローカルに【動画データ】と【文字起こしテキスト】が保存されます",
  "recording.startConfirmBodyLine2":
    "(文字起こしテキストは参加者がPC版Chrome・Edgeの方の音声のみ変換されます)",
  "recording.leaveWhileRecordingTitle": "録画中ですが会議エリアから退出しますか?",
  "recording.leaveWhileRecordingBody": "(録画は停止しローカルに保存されます)",
  "recording.exitRoomWhileRecordingTitle": "録画中ですが退室しますか?",
  "recording.lockErrorMessage": "鍵を閉めた人しか開けることはできません",

  "meeting.joinConfirmTitle": "会議室に入室しますか?",
  "meeting.joinedSelfLabel": "あなた",

  "announcement.enableConfirmTitle": "全体アナウンス機能をオンにしますか?",
  "announcement.enableConfirmBody": "※マイクONにするとルーム参加者全員に音声が届きます",

  "room.hangerAria": "参加者一覧を開く",
  "room.lockedZoneNotice": "鍵がかかっています",
  "room.closeAria": "閉じる",
  "room.guestDefaultName": "ゲスト{id}",
  "room.sidebarResizeAria": "サイドバーの幅を変更",
  "room.carOnAria": "車を降りる",
  "room.carOffAria": "車に乗る",
  "room.fullMapZoomInAria": "拡大",
  "room.fullMapZoomOutAria": "縮小",
  "room.resetZoom": "元の画面",
  "room.assetsLoading": "Loading…",
  "room.mapLoading": "Loading...",
  "room.kickedByAdmin": "管理者により退出させられました。まもなく退出します...",
  "room.roomChangedByAdmin": "管理者がルームを変更しました。強制退出されます",
  "room.planChangedByAdmin": "管理者がプランを変更したため、まもなく退出します...",
  "room.roomFull": "このルームは満員です(最大{max}人)。しばらくしてから再度お試しください。",
  "room.maintenanceForceLeave": "メンテナンスのため、まもなく退出します...",
  "room.versionForceReload": "新バージョンに更新するため、まもなく再読み込みします...",
  "room.versionManualReloadRequired": "更新が必要です。他のタブを閉じて再読み込みしてください。",

  "versionWatcher.updateAvailable": "新バージョンがあります。",
  "versionWatcher.updateButton": "更新",
  "versionWatcher.laterButton": "後で",
  "versionWatcher.manualReloadRequired": "更新が必要です。他のタブを閉じて再読み込みしてください。",

  "tabs.participants": "参加者",
  "tabs.chat": "チャット",
  "tabs.notifications": "通知",
  "tabs.settings": "設定",
  "room.yourself": "自分",

  "settings.avatarLabel": "アバター",
  "settings.avatarModeAvatar": "アバター",
  "settings.avatarModeIcon": "アイコン",
  "settings.iconUploadButton": "画像をアップロード",
  "settings.iconUploading": "アップロード中...",
  "settings.iconSquareHint": "※正方形の画像推奨",
  "settings.iconInvalidType": "対応していない画像形式です(JPEG/PNG/WebPのみ)",
  "settings.iconTooLarge": "画像サイズは10MBまでです",
  "settings.iconUploadFailed": "画像のアップロードに失敗しました。時間をおいて再度お試しください。",
  "settings.iconDeleteConfirm": "アイコン画像を削除しますか?",
  "settings.carLabel": "車(shift + x)",
  "settings.displayNameLabel": "表示名",
  "settings.statusLabel": "ステータス",
  // ユーザー要望(2026-11-25)。設定パネルの管理用ボタンのまとまりの見出し。
  "settings.adminMenu": "管理メニュー",

  "presence.available": "通話可能",
  "presence.busy": "取込み中",
  "presence.away": "離席中",
  "presence.chatOnly": "チャットのみ可",

  "room.goToMasterPanel": "マスター画面へ",

  "room.showOccupants": "在籍者",
  "room.occupantsModalTitle": "在室者一覧",
  "room.occupantsModalCount": "{count}人が在室中",
  "room.occupantsModalSelfTag": "(自分)",
  "room.occupantsModalEmpty": "在室者がいません",
  "room.occupantsModalInCallTag": "ビデオ通話中",
  "room.occupantsOnline": "オンライン",
  "room.occupantsOffline": "オフライン",
  "room.occupantsBlocked": "ブロック中",
  "room.occupantsLastLogin": "最終ログイン: {date}",
  "room.occupantsBlock": "ブロック",
  "room.occupantsUnblock": "ブロック解除",
  "room.occupantsBlockOfflineConfirm":
    "{name}さんを、管理者が解除するまで入室できないようにします。よろしいですか?",

  "room.inviteRoomModalTitle": "招待・ルーム",
  "room.roomDesignChangeConfirm":
    "あなたを含め、今ルームにいる全員がいったん退出し、画面が再読み込みされます。よろしいですか?",
  "room.billingModalTitle": "お支払い・プラン",
  "room.announcementsModalTitle": "お知らせ",
  "room.billingLeaveConfirm":
    "お支払いの画面に移動すると、ルームから一度退出します(お手続きの後は入室画面に戻ります)。続けますか?",
  "room.billingBlockedWhileRecording":
    "録画中はお支払いの画面に移動できません。録画を停止してからお試しください。",

  "settings.micLabel": "マイク",
  "settings.noiseSuppressionLabel": "ノイズ抑制",
  "settings.speechBubbleLabel": "吹き出し",
  "settings.showLabel": "表示する",
  "settings.bubbleContentPlaceholder": "吹き出しの内容",
  "settings.charCount": "{count}/{max}文字",
  "common.minutesSeconds": "{minutes}分{seconds}秒",

  "bugReportOption.category.会議(音声・映像)": "会議(音声・映像)",
  "bugReportOption.category.画面共有": "画面共有",
  "bugReportOption.category.文字起こし": "文字起こし",
  "bugReportOption.category.録画・録音": "録画・録音",
  "bugReportOption.category.ログイン": "ログイン",
  "bugReportOption.category.その他": "その他",
  "bugReportOption.issueType.動かない・止まる": "動かない・止まる",
  "bugReportOption.issueType.音声が途切れる": "音声が途切れる",
  "bugReportOption.issueType.文字起こしが間違う・抜ける": "文字起こしが間違う・抜ける",
  "bugReportOption.issueType.表示がおかしい": "表示がおかしい",
  "bugReportOption.issueType.遅い・重い": "遅い・重い",
  "bugReportOption.issueType.その他": "その他",
  "bugReportOption.reproducibility.毎回": "毎回",
  "bugReportOption.reproducibility.ときどき": "ときどき",
  "bugReportOption.reproducibility.1回だけ": "1回だけ",

  "admin.unreadAnnouncementsAria": "未読のお知らせがあります",

  "admin.forceLeaveConfirm":
    "{name}さんを強制退出させ、管理者が解除するまで再入室できないようにします。よろしいですか?",
  "admin.unnamed": "(名前未設定)",
  "admin.roomNotFound": "ルームが見つかりません",
  "admin.banFailedWarning":
    "退出させましたが、再入室防止(BAN)の登録に失敗しました。データベースの設定を確認してください。",
  "admin.forceLeaveFailed": "退出処理に失敗しました",
  "admin.unbanFailed": "解除に失敗しました",
  "admin.cannotKickSelf": "自分自身を強制退出させることはできません",
  "admin.identityMismatch":
    "対象者の識別情報が一致しないため、操作を中止しました(なりすましの可能性があります)",
  "admin.identityUnverifiedWarning":
    "退出させましたが、本人確認ができなかったためBANしていません。",
  "admin.accountVerificationFailed": "アカウント情報の確認に失敗しました",
  "admin.banListFailed": "BAN一覧の取得に失敗しました",
  "admin.memberListFailed": "メンバー一覧の取得に失敗しました",
  "admin.targetNotMember": "対象の利用者が見つかりません",
  "admin.blockFailed": "ブロックに失敗しました",
  "admin.livekitDisconnectFailedWarning":
    "LiveKitからの強制退去に失敗しました。本人がまだ通話に参加している場合があるため、手動でご確認ください。",
  "admin.livekitDisconnectTimeoutWarning":
    "LiveKitからの退出を確認できませんでした(応答タイムアウト)。本人がまだ通話に参加している場合があるため、手動でご確認ください。",
  "admin.loginRequired": "ログインが必要です",

  "admin.roomDesign": "ルームデザイン",
  "admin.noRoomDesigns": "利用できるルームデザインがまだありません。マスター画面で作成してください。",
  "admin.applying": "適用中...",
  "admin.currentlyApplied": "適用中",
  "admin.apply": "適用",
  "admin.roomDesignNotFound": "ルームデザインが見つかりません",
  "admin.roomTemplateUpdateFailed": "ルームデザインの変更に失敗しました",
  "admin.roomInfoLoadFailed": "ルーム情報の取得に失敗しました",

  "admin.logoChangeNoticeImmediate":
    "ロゴの変更は、今ルームにいる人を含めて、すぐに反映されます",

  "admin.inviterNameHint":
    "招待者名(招待URLからのログイン画面に「〇〇〇さんからの招待」と表示されます)",
  "admin.inviterNamePlaceholder": "例: 山田太郎",
  "admin.saving": "保存中...",
  "admin.saved": "保存しました",
  "admin.save": "保存",
  "admin.inviteUrl": "招待URL",
  "admin.copied": "コピーしました",
  "admin.copy": "コピー",
  "admin.copyFailed": "コピーに失敗しました。手動で選択してコピーしてください。",
  "admin.regenerateConfirm": "招待URLを再発行します。今のURLは無効になりますが、よろしいですか?",
  "admin.regenerateTokenFailed": "招待URLの再発行に失敗しました",
  "admin.inviterNameUpdateFailed": "招待者名の更新に失敗しました",
  "admin.inviteInfoLoadFailed": "招待情報の取得に失敗しました",
  "admin.regenerateUrl": "URLを再発行",
  "admin.regenerateNote": "※古いURLは無効になります",

  "admin.contractPlan": "契約プラン",
  "admin.trialRemaining":
    "無料トライアル期間:残り{days}日({date}まで)。期間終了後は自動的に無料プランに戻ります。",
  "admin.currentPlanBadge": "現在のプラン",
  "admin.simultaneousCapacity": "同時入室: {count}人",
  "admin.screenShareLabel": "画面共有:",
  "admin.videoCallLabel": "ビデオ通話:",
  "admin.voiceCallLabel": "音声通話:",
  "admin.voiceCallUnlimited": "無制限",
  "admin.historyRetentionLabel": "チャット履歴保管期間:",
  "admin.recordingLabel": "画面録画・文字起こし:",
  "admin.available": "利用可",
  "admin.unavailable": "利用不可",
  "admin.inUse": "利用中",
  "admin.changePlan": "プランを変更する",
  "admin.subscribeThisPlan": "このプランで契約する",
  "admin.cancelPlan": "解約する",
  "admin.paymentMethodChange": "支払い情報変更",
  "admin.billingHistory": "請求履歴",
  "admin.billingHistoryLink": "お支払い方法・請求履歴の確認はこちらから",
  "admin.billingHistoryNone": "請求履歴はまだありません。",
  "admin.priceLabel": "{yen}円/月",
  "admin.historyRetention.7日": "7日",
  "admin.historyRetention.1ヶ月": "1ヶ月",
  "admin.historyRetention.3ヶ月": "3ヶ月",
  "admin.dailyLimitPerPerson": "1人/1日{minutes}分",

  "admin.announcementsNone": "まだ登録されていません",
  "admin.announcementUnread": "未読",
  "admin.announcementSelectPrompt": "左の一覧から選択してください",

  "admin.logout": "ログアウト",
  "admin.loggingOut": "ログアウト中...",
};

const en: Record<string, string> = {
  "common.or": "or",
  "common.processing": "Processing...",
  "common.networkError":
    "A network error occurred. Please check your connection.",
  "common.footerTerms": "Terms of Service",
  "common.footerPrivacy": "Privacy Policy",
  "common.footerTokushoho": "Specified Commercial Transactions Act Notice",

  "login.tabLogin": "Log in",
  "login.tabSignup": "Sign up",
  "login.pleaseLogin": "Please log in",
  "login.invitedBy": "Invited by {name}",
  "login.joinAsGuest": "You'll join the invited room as a guest",
  "login.codeSentTo":
    "We sent a verification code to {email}. Please enter the code from the email.",
  "login.resetPasswordTitle": "Reset password",
  "login.setNewPasswordTitle": "Set a new password",
  "login.displayNamePlaceholder": "Display name (optional)",
  "login.emailPlaceholder": "Email address",
  "login.passwordPlaceholder": "Password",
  "login.passwordConfirmPlaceholder": "Confirm password",
  "login.codePlaceholder": "Verification code",
  "login.newPasswordPlaceholder": "New password",
  "login.newPasswordConfirmPlaceholder": "Confirm new password",
  "login.submitSignup": "Sign up",
  "login.submitVerify": "Verify",
  "login.submitSend": "Send",
  "login.submitUpdate": "Update",
  "login.forgotPassword": "Forgot your password?",
  "login.resendCode": "Didn't get the code? Resend",
  "login.backToLogin": "Back to login",
  "login.logoAlt": "Logo",
  "login.agreeToTermsPrefix": "I agree to the ",
  "login.agreeToTermsAnd": " and ",
  "login.agreeToTermsSuffix": ".",
  "login.googleConsentPrefix": "By continuing, you agree to the ",
  "login.googleConsentSuffix": ".",

  "error.emailPasswordRequired": "Please enter your email address and password.",
  "error.passwordTooShort": "Password must be at least 6 characters.",
  "error.passwordMismatch": "Passwords do not match.",
  "error.alreadyRegistered":
    "This email address is already registered. Please log in, or reset your password if you've forgotten it.",
  "error.signupFailed":
    "Sign-up failed. Please check your details and try again later.",
  "error.codeRequired": "Please enter the verification code.",
  "error.codeInvalid":
    "The code is incorrect or has expired. Please resend and try again.",
  "error.resendFailed": "Failed to resend. Please try again later.",
  "success.codeResent": "The verification code has been resent.",
  "error.emailRequired": "Please enter your email address.",
  "error.sendFailed": "Failed to send. Please try again later.",
  "error.updateFailed": "Failed to update. Please try again later.",
  "success.passwordUpdated": "Your password has been updated.",
  "error.googleLoginFailed": "Failed to start login. Please try again later.",
  "error.loginTooManyAttempts":
    "Too many login attempts. Please wait a while and try again.",
  "error.loginInvalidCredentials": "Incorrect email address or password.",
  "error.captchaLoadFailed":
    "Could not load the security check. Please check whether an ad blocker is enabled.",
  "error.agreementRequired":
    "You must agree to the Terms of Service and Privacy Policy.",

  "google.connecting": "Connecting...",
  "google.signIn": "Sign in with Google",

  "authError.cancelled": "Login was cancelled.",
  "authError.auth_failed": "Login failed. Please try again.",
  "authError.session_expired": "Your session has expired. Please log in again.",
  "authError.network":
    "A network error occurred. Please check your connection and try again.",
  "authError.invalid_invite":
    "This invite link is invalid. Please ask the admin who invited you to send a new one.",
  "authError.session_superseded":
    "This session has ended because you logged in elsewhere.",
  "lobby.invalidInviteRejoined":
    "This invite link is no longer valid (it may have been reissued). You can still enter any room you've already joined, as usual. If you need a new invite link, please contact the admin who invited you.",
  "lobby.billingCheckoutSuccess":
    "Payment completed. It may take a moment for your plan change to take effect.",
  "lobby.billingPortalReturned":
    "You're back from the billing page. It may take a moment for any changes to take effect.",
  "billing.backToRoom": "Back to the entry screen",

  "plan.createRoomTitle": "Create your room",
  "plan.createRoomDescription":
    "You can try Standard-plan features free for {days} days (no credit card required). From day {nextDay} onward, you'll automatically switch to the Free plan. You can sign up for a paid plan anytime after creating your room.",
  "plan.createRoomButton": "Create a room and start your free trial",
  "plan.createRoomGenericError": "Failed to start. Please try again later.",

  "lang.buttonLabel": "言語/Language",
  "lang.japanese": "Japanese",
  "lang.english": "English",

  "lobby.noRoomYet": "We couldn't set up your room. Please contact us.",
  "lobby.title": "Lobby",
  "lobby.subtitle": "Choose a room to enter",
  "lobby.onlineCount": "{count}/{max}",
  "lobby.maintenanceNotice": "[Maintenance Notice]",
  "lobby.maintenancePeriod": "Period:",
  "lobby.namePlaceholder": "e.g. Mike",
  "lobby.maintenanceInProgress": "Under maintenance",
  "lobby.checking": "Checking...",
  "lobby.enterRoom": "Enter",
  "lobby.roomOfOwner": "{name}'s room",
  "lobby.logoSectionTitle": "In-room logo",
  "lobby.logoNone": "No logo",
  "lobby.logoUploadButton": "Change",
  "lobby.logoUploading": "Uploading...",
  "lobby.logoResetButton": "Reset to default",
  "lobby.logoChangeNotice":
    "Logo changes take effect the next time you enter the room",
  "lobby.logoPlanRestricted": "* Available on the Standard and Pro plans only",
  "lobby.resetRoomLogoConfirm": "Reset to the default logo?",

  "roomList.yourRoomBadge": "Your room",
  "roomList.createRoomButton": "Create a room",
  "roomList.lastAccessed": "Last visited: {date}",
  "roomList.empty": "You haven't joined any rooms yet.",
  "roomList.loadFailed":
    "We couldn't load your room list. Please try again.",
  "roomList.moreOptionsAria": "More options",
  "roomList.remove": "Remove from list",
  "roomList.removeConfirmTitle": "Remove this room from your list?",
  "roomList.removeConfirmBody":
    "This room will no longer appear in your list. To join again, you'll need an invite link from the room's admin.",
  "roomList.removeButton": "Remove",
  "roomList.removeFailed": "Couldn't remove the room. Please try again.",

  "room.disabledInWorkArea": "Not available inside a work area",
  "room.mic.onTitle": "Mic: ON (click to mute)",
  "room.mic.offTitle": "Mic: OFF (click to unmute)",
  "room.mic.turnOffAria": "Turn mic off",
  "room.mic.turnOnAria": "Turn mic on",
  "room.screenShare.activeTitle": "Screen sharing: ON (click to stop)",
  "room.screenShare.startTitle": "Share your screen",
  "room.screenShare.stopAria": "Stop screen sharing",
  "room.screenShare.startAria": "Start screen sharing",
  "room.videoCall.activeTitle": "Video call: ON (click to end)",
  "room.videoCall.startTitle": "Start a video call",
  "room.videoCall.stopAria": "End video call",
  "room.videoCall.startAria": "Start video call",
  "room.announcement.disabled": "Not available inside a work area or meeting room",
  "room.announcement.onTitle": "Announcement: ON (click to turn off)",
  "room.announcement.offTitle": "Announcement: OFF (click to turn on)",
  "room.announcement.turnOffAria": "Turn announcement off",
  "room.announcement.turnOnAria": "Turn announcement on",
  "room.record.disabledDefault": "This action isn't available right now",
  "room.record.stopTitle": "Stop recording",
  "room.record.startTitle": "Start screen recording",
  "room.record.transcriptionWarning": "Transcription is temporarily failing",
  "room.telop.hide": "Hide the live captions",
  "room.telop.show": "Show live captions",
  "room.leave": "Leave the room",
  "room.avatarAlt": "Avatar",
  "room.carAlt": "Car",

  "bugReport.title": "Report a bug",
  "bugReport.close": "Close",
  "bugReport.thanksLine1": "Thank you for your report.",
  "bugReport.thanksLine2":
    "Our team will review it and use it to improve the product.",
  "bugReport.fieldCategory": "Which feature was affected?",
  "bugReport.fieldIssueType": "What happened?",
  "bugReport.fieldDescription": "Details",
  "bugReport.fieldOccurredAt": "When did it happen?",
  "bugReport.fieldReproducibility": "Is it reproducible?",
  "bugReport.fieldReproSteps": "How can we reproduce it?",
  "bugReport.selectPlaceholder": "Please select",
  "bugReport.descriptionPlaceholder":
    "e.g. \"The first word gets cut off right after unmuting.\"",
  "bugReport.reproStepsPlaceholder": "Steps to reproduce (as much as you know)",
  "bugReport.cancel": "Cancel",
  "bugReport.submit": "Submit",
  "bugReport.submitting": "Submitting...",
  "bugReport.errorSelectAll": "Please select all the dropdown fields",
  "bugReport.errorDescriptionRequired": "Please enter the details",
  "bugReport.errorSubmitFailed": "Failed to submit. Please try again later.",

  "common.unknownError": "Unknown error",
  "common.sendFailedRetry": "Failed to send. Please try again later.",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.saving": "Saving...",
  "common.yes": "Yes",
  "common.no": "No",
  "common.loading": "Loading...",
  "common.edit": "Edit",
  "common.delete": "Delete",
  "common.copy": "Copy",
  "common.close": "Close",

  "chat.historyFetchFailed": "Failed to load chat history.",
  "chat.historyFetchFailedWithReason": "Failed to load chat history ({reason})",
  "chat.groupHistoryFetchFailed": "Failed to load group chat history.",
  "chat.groupHistoryFetchFailedWithReason":
    "Failed to load group chat history ({reason})",
  "chat.threadListFetchFailedWithReason": "Failed to load chat list ({reason})",
  "chat.imageUploadLimitReached": "You've reached today's upload limit of {limit} images",
  "chat.imageByteLimitReached": "You've reached today's image sending limit (resets daily at 4:00 JST)",
  "chat.imageUploadFailed": "Failed to upload the image",
  "chat.imageUploadFailedRetry": "Failed to upload the image. Please try again later.",
  "chat.imageSaveFailed": "Failed to save the image",
  "chat.imageSaveFailedRetry": "Failed to save the image. Please try again later.",
  "chat.editFailedRetry": "Failed to edit. Please try again later.",
  "chat.deleteFailedRetry": "Failed to delete. Please try again later.",
  "chat.reactionUpdateFailed": "Failed to update the reaction.",
  "chat.selectParticipantPrompt": "Select a participant to start chatting",
  "chat.createGroupChat": "＋ New group chat",
  "chat.leftUser": "User who left",
  "chat.closeChatAria": "Close chat",
  "chat.noMessagesYet": "No messages yet",
  "chat.unreadBadgeTitle": "You have unread messages",
  "chat.imageLoadFailed": "Couldn't load",
  "chat.tapToRetry": "Tap to retry",
  "chat.attachedImageAlt": "Attached image",
  "chat.editedLabel": "(edited) ",
  "chat.jumpToLatestAria": "Jump to latest message",
  "chat.editing": "Editing",
  "chat.expandImageAria": "Expand attached image",
  "chat.removeAttachmentAria": "Remove attachment",
  "chat.uploadingProgress": "Uploading ({index}/{total}) {percent}%",
  "chat.compressingProgress": "Compressing… ({index}/{total})",
  "chat.attachImageTitle": "Attach an image",
  "chat.messagePlaceholder": "Type a message",
  "chat.update": "Update",
  "chat.sending": "Sending...",
  "chat.send": "Send",
  "chat.everyoneOption": "Everyone",
  "chat.group": "Group",
  "chat.selectionCopy": "Copy selection",
  "chat.partialCopy": "Copy part",
  "chat.deleteConfirm": "Delete this message? Are you sure?",
  "chat.imageSaving": "Saving...",
  "chat.saveImage": "Save image",
  "chat.imageLoading": "Loading...",

  "notifications.loading": "Loading...",
  "notifications.fetchFailedWithReason": "Failed to load notifications ({reason})",
  "notifications.none": "No notifications",
  "notifications.mentionedByName": "{name} mentioned you",
  "notifications.mentionedByNameEveryone": "{name} mentioned everyone",
  "notifications.groupChatLabel": "📝 Direct message",

  "group.createModalTitle": "Create a group chat",
  "group.participantsHint": "Participants (only people currently in the room can be selected)",
  "group.noOtherParticipants": "There's no one else in the room right now.",
  "group.creating": "Creating...",
  "group.create": "Create",
  "group.renameMenuItem": "Rename group",
  "group.leaveMenuItem": "Leave this chat",
  "group.renameModalTitle": "Rename group",
  "group.namePlaceholder": "Group name",
  "group.leaveConfirmTitle": "Leave this chat?",
  "group.leaveConfirmBody":
    "The history will disappear from your screen and you'll stop receiving notifications for it. Other members will be notified that you left.",
  "group.leaving": "Leaving...",
  "group.leave": "Leave",
  "group.alreadyExists": "A chat with the selected members already exists",
  "group.createFailedRetry": "Failed to create. Please try again later.",
  "group.renameFailedRetry": "Failed to change. Please try again later.",
  "group.leaveFailedRetry": "Failed to leave. Please try again later.",
  "group.fallbackName": "Group",

  "screenShare.disabledInWorkArea": "Screen sharing isn't available inside a work area.",
  "screenShare.dailyLimitReached":
    "You've reached today's screen-sharing time limit (resets at 4:00 AM).",
  "screenShare.unsupportedDevice":
    "This device/browser doesn't support screen sharing. Please try a PC browser.",
  "screenShare.notConnected": "Not connected to the voice server. Please wait a moment and try again.",
  "screenShare.trackUnavailable": "Couldn't get the screen-share track",
  "screenShare.disconnected":
    "Screen sharing was disconnected. Please start sharing again.",
  "screenShare.dailyLimitReachedAutoStop":
    "Screen sharing was ended because you reached today's time limit.",
  "screenShare.yourPreviewAlt": "Your screen-share preview",
  "screenShare.sharing": "Sharing...",
  "screenShare.yourScreen": "Your screen",
  "screenShare.stopAria": "Stop screen sharing",
  "screenShare.fullscreenAria": "Show {name}'s screen in full screen",
  "screenShare.peerPreviewAlt": "{name}'s screen-share preview",
  "screenShare.joining": "Joining...",
  "screenShare.peerScreen": "{name}'s screen",
  "screenShare.activeSharerBanner": "{name} is sharing their screen",
  "screenShare.shrinkAria": "Shrink the screen-share area",
  "screenShare.expandAria": "Expand the screen-share area",
  "screenShare.fullscreenButtonAria": "Full screen",
  "screenShare.fullscreenButtonLabel": "Full screen",
  "screenShare.shrinkFullscreenAria": "Shrink",
  "screenShare.expandFullscreenAria": "Expand",
  "screenShare.closeFullscreenAria": "Close full screen",

  "videoCall.disabledInWorkArea": "Video calls aren't available inside a work area.",
  "videoCall.dailyLimitReached":
    "You've reached today's video-call time limit (resets at 4:00 AM).",
  "videoCall.notConnected": "Not connected to the voice server. Please wait a moment and try again.",
  "videoCall.trackUnavailable": "Couldn't get the camera track",
  "videoCall.cameraUnavailable":
    "Couldn't use the camera. Please check your browser's camera permission settings.",
  "videoCall.dailyLimitReachedAutoStop":
    "The video call was ended because you reached today's time limit.",
  "videoCall.you": "You",
  "videoCall.endAria": "End video call",
  "videoCall.yourCamera": "Your camera",

  "mic.disabledInWorkArea": "Voice calls aren't available inside a work area.",
  "mic.dailyLimitReached":
    "You've reached today's voice-call time limit (resets at 4:00 AM).",
  "mic.notConnected": "Not connected to the voice server. Please wait a moment and try again.",
  "mic.permissionDenied":
    "Couldn't use the microphone. Please check the mic permission near your browser's address bar.",
  "mic.disabledInWorkAreaShort": "Not available inside a work area.",
  "mic.disabledInMeetingRoom": "Not available inside a meeting room.",
  "mic.dailyLimitReachedAutoOff":
    "Your mic was turned off because you reached today's voice-call time limit.",
  "mic.connectionFailed":
    "Failed to connect to the voice server. Please try again later.",

  "recording.savingLocallyTitle": "Saving the recording/transcript locally",
  "recording.savingProgress": "Saving transcript: {percent}%",
  "recording.remainingVoiceTitle": "Remaining voice-call time today (resets at 4:00 AM)",
  "recording.remainingVoice": "{time} left",
  "recording.remainingScreenShareTitle": "Remaining screen-share time today (resets at 4:00 AM)",
  "recording.remainingVideoCallTitle": "Remaining video-call time today (resets at 4:00 AM)",
  "recording.meetingMode": "Meeting mode",
  "recording.lockAria": "Unlock",
  "recording.unlockAria": "Lock",
  "recording.planNotEligible": "Screen recording/transcription isn't available on the current plan",
  "recording.browserUnsupported": "This browser doesn't support screen recording",
  "recording.stoppingInProgress": "Stopping (waiting for transcription to finish)",
  "recording.preparing": "Preparing transcription…",
  "recording.ownerRecording": "{name} is recording",
  "recording.transcriptionLoadFailed":
    "Failed to load transcription (speech won't be saved)",
  "recording.modelPreparing": "Preparing transcription…{percent}%",
  "recording.closeMeetingViewAria": "Close meeting view",
  "recording.startConfirmTitle": "Start screen recording?",
  "recording.startConfirmBodyLine1":
    "※ After you stop, a [video file] and a [transcript] will be saved locally on the device that started the recording",
  "recording.startConfirmBodyLine2":
    "(Only speech from participants using Chrome/Edge on PC will be transcribed)",
  "recording.leaveWhileRecordingTitle": "Leave the meeting area while recording?",
  "recording.leaveWhileRecordingBody": "(Recording will stop and be saved locally)",
  "recording.exitRoomWhileRecordingTitle": "Leave the room while recording?",
  "recording.lockErrorMessage": "Only the person who locked it can unlock it",

  "meeting.joinConfirmTitle": "Join the meeting room?",
  "meeting.joinedSelfLabel": "You",

  "announcement.enableConfirmTitle": "Turn on the room-wide announcement feature?",
  "announcement.enableConfirmBody": "※ With your mic on, your voice will reach everyone in the room",

  "room.hangerAria": "Open participant list",
  "room.lockedZoneNotice": "This is locked",
  "room.closeAria": "Close",
  "room.guestDefaultName": "Guest{id}",
  "room.sidebarResizeAria": "Resize sidebar width",
  "room.carOnAria": "Get out of the car",
  "room.carOffAria": "Get in the car",
  "room.fullMapZoomInAria": "Zoom in",
  "room.fullMapZoomOutAria": "Zoom out",
  "room.resetZoom": "Reset",
  "room.assetsLoading": "Loading…",
  "room.mapLoading": "Loading...",
  "room.kickedByAdmin": "You were removed by an admin. You'll be disconnected shortly...",
  "room.roomChangedByAdmin": "An admin changed the room. You'll be disconnected.",
  "room.planChangedByAdmin": "An admin changed the plan, so you'll be disconnected shortly...",
  "room.roomFull": "This room is full (max {max} people). Please try again later.",
  "room.maintenanceForceLeave": "You'll be disconnected shortly for maintenance...",
  "room.versionForceReload": "Reloading shortly to update to the latest version...",
  "room.versionManualReloadRequired": "An update is required. Please close other tabs and reload.",

  "versionWatcher.updateAvailable": "A new version is available.",
  "versionWatcher.updateButton": "Update",
  "versionWatcher.laterButton": "Later",
  "versionWatcher.manualReloadRequired": "An update is required. Please close other tabs and reload.",

  "tabs.participants": "Participants",
  "tabs.chat": "Chat",
  "tabs.notifications": "Notifications",
  "tabs.settings": "Settings",
  "room.yourself": "You",

  "settings.avatarLabel": "Avatar",
  "settings.avatarModeAvatar": "Avatar",
  "settings.avatarModeIcon": "Icon",
  "settings.iconUploadButton": "Upload image",
  "settings.iconUploading": "Uploading...",
  "settings.iconSquareHint": "* A square image is recommended",
  "settings.iconInvalidType": "Unsupported image format (JPEG/PNG/WebP only)",
  "settings.iconTooLarge": "The image must be 10MB or smaller",
  "settings.iconUploadFailed": "Failed to upload the image. Please try again later.",
  "settings.iconDeleteConfirm": "Delete this icon image?",
  "settings.carLabel": "Car (shift + x)",
  "settings.displayNameLabel": "Display name",
  "settings.statusLabel": "Status",
  "settings.adminMenu": "Admin menu",

  "presence.available": "Available",
  "presence.busy": "Busy",
  "presence.away": "Away",
  "presence.chatOnly": "Chat only",

  "room.goToMasterPanel": "Go to master screen",

  "room.showOccupants": "Members",
  "room.occupantsModalTitle": "Occupants",
  "room.occupantsModalCount": "{count} people present",
  "room.occupantsModalSelfTag": "(you)",
  "room.occupantsModalEmpty": "No one is here",
  "room.occupantsModalInCallTag": "On video call",
  "room.occupantsOnline": "Online",
  "room.occupantsOffline": "Offline",
  "room.occupantsBlocked": "Blocked",
  "room.occupantsLastLogin": "Last login: {date}",
  "room.occupantsBlock": "Block",
  "room.occupantsUnblock": "Unblock",
  "room.occupantsBlockOfflineConfirm":
    "This will prevent {name} from joining until an admin allows it. Are you sure?",

  "room.inviteRoomModalTitle": "Invite & Room",
  "room.roomDesignChangeConfirm":
    "This will disconnect everyone currently in the room, including you, and the page will reload. Are you sure?",
  "room.billingModalTitle": "Billing & Plan",
  "room.announcementsModalTitle": "Announcements",
  "room.billingLeaveConfirm":
    "Moving to the payment page will take you out of the room (you'll return to the entry screen afterward). Continue?",
  "room.billingBlockedWhileRecording":
    "You can't go to the payment page while recording. Please stop the recording first.",

  "settings.micLabel": "Mic",
  "settings.noiseSuppressionLabel": "Noise suppression",
  "settings.speechBubbleLabel": "Speech bubble",
  "settings.showLabel": "Show",
  "settings.bubbleContentPlaceholder": "Speech bubble text",
  "settings.charCount": "{count}/{max} characters",
  "common.minutesSeconds": "{minutes}m {seconds}s",

  "bugReportOption.category.会議(音声・映像)": "Meeting (audio/video)",
  "bugReportOption.category.画面共有": "Screen sharing",
  "bugReportOption.category.文字起こし": "Transcription",
  "bugReportOption.category.録画・録音": "Recording",
  "bugReportOption.category.ログイン": "Login",
  "bugReportOption.category.その他": "Other",
  "bugReportOption.issueType.動かない・止まる": "Not working / frozen",
  "bugReportOption.issueType.音声が途切れる": "Audio cutting out",
  "bugReportOption.issueType.文字起こしが間違う・抜ける":
    "Transcription is wrong or missing text",
  "bugReportOption.issueType.表示がおかしい": "Display looks wrong",
  "bugReportOption.issueType.遅い・重い": "Slow / laggy",
  "bugReportOption.issueType.その他": "Other",
  "bugReportOption.reproducibility.毎回": "Every time",
  "bugReportOption.reproducibility.ときどき": "Sometimes",
  "bugReportOption.reproducibility.1回だけ": "Just once",

  "admin.unreadAnnouncementsAria": "You have unread announcements",

  "admin.forceLeaveConfirm":
    "This will remove {name} and prevent them from rejoining until an admin allows it. Are you sure?",
  "admin.unnamed": "(No name set)",
  "admin.roomNotFound": "Room not found",
  "admin.banFailedWarning":
    "The participant was removed, but blocking them from rejoining failed. Please check the database configuration.",
  "admin.forceLeaveFailed": "Failed to remove the participant",
  "admin.unbanFailed": "Failed to allow rejoining",
  "admin.cannotKickSelf": "You can't remove yourself",
  "admin.identityMismatch":
    "The target's identity could not be confirmed, so no action was taken (possible impersonation)",
  "admin.identityUnverifiedWarning":
    "The participant was removed, but they weren't banned because their identity couldn't be verified.",
  "admin.accountVerificationFailed": "Failed to verify your account",
  "admin.banListFailed": "Failed to load the ban list",
  "admin.memberListFailed": "Failed to load the member list",
  "admin.targetNotMember": "Could not find that member",
  "admin.blockFailed": "Failed to block",
  "admin.livekitDisconnectFailedWarning":
    "Failed to remove the participant from LiveKit. They may still be in the call, so please check manually.",
  "admin.livekitDisconnectTimeoutWarning":
    "Couldn't confirm the removal from LiveKit (the request timed out). They may still be in the call, so please check manually.",
  "admin.loginRequired": "You need to be logged in",

  "admin.roomDesign": "Room design",
  "admin.noRoomDesigns": "No room designs are available yet. Please create one in the master screen.",
  "admin.applying": "Applying...",
  "admin.currentlyApplied": "Currently applied",
  "admin.apply": "Apply",
  "admin.roomDesignNotFound": "Room design not found",
  "admin.roomTemplateUpdateFailed": "Failed to change the room design",
  "admin.roomInfoLoadFailed": "Failed to load room information",

  "admin.logoChangeNoticeImmediate":
    "Logo changes take effect immediately, including for anyone currently in the room",

  "admin.inviterNameHint":
    "Inviter name (shown as \"Invited by ___\" on the login screen reached via the invite link)",
  "admin.inviterNamePlaceholder": "e.g. Taro Yamada",
  "admin.saving": "Saving...",
  "admin.saved": "Saved",
  "admin.save": "Save",
  "admin.inviteUrl": "Invite URL",
  "admin.copied": "Copied",
  "admin.copy": "Copy",
  "admin.copyFailed": "Failed to copy. Please select and copy it manually.",
  "admin.regenerateConfirm":
    "This will regenerate the invite URL. The current URL will stop working. Are you sure?",
  "admin.regenerateTokenFailed": "Failed to reissue the invite URL",
  "admin.inviterNameUpdateFailed": "Failed to update the inviter name",
  "admin.inviteInfoLoadFailed": "Failed to load invite information",
  "admin.regenerateUrl": "Regenerate URL",
  "admin.regenerateNote": "※ The old URL will stop working",

  "admin.contractPlan": "Subscription plan",
  "admin.trialRemaining":
    "Free trial: {days} day(s) left (until {date}). You'll automatically return to the Free plan afterward.",
  "admin.currentPlanBadge": "Current plan",
  "admin.simultaneousCapacity": "Concurrent capacity: {count}",
  "admin.screenShareLabel": "Screen sharing:",
  "admin.videoCallLabel": "Video call:",
  "admin.voiceCallLabel": "Voice call:",
  "admin.voiceCallUnlimited": "Unlimited",
  "admin.historyRetentionLabel": "Chat history retention:",
  "admin.recordingLabel": "Screen recording/transcription:",
  "admin.available": "Available",
  "admin.unavailable": "Not available",
  "admin.inUse": "In use",
  "admin.changePlan": "Change plan",
  "admin.subscribeThisPlan": "Subscribe to this plan",
  "admin.cancelPlan": "Cancel subscription",
  "admin.paymentMethodChange": "Update payment method",
  "admin.billingHistory": "Billing history",
  "admin.billingHistoryLink": "View payment method & billing history",
  "admin.billingHistoryNone": "No billing history yet.",
  "admin.priceLabel": "¥{yen}/month",
  "admin.historyRetention.7日": "7 days",
  "admin.historyRetention.1ヶ月": "1 month",
  "admin.historyRetention.3ヶ月": "3 months",
  "admin.dailyLimitPerPerson": "{minutes} min/person/day",

  "admin.announcementsNone": "Nothing posted yet",
  "admin.announcementUnread": "Unread",
  "admin.announcementSelectPrompt": "Select an item from the list on the left",

  "admin.logout": "Log out",
  "admin.loggingOut": "Logging out...",
};

export const translations: Record<Locale, Record<string, string>> = { ja, en };

export function translate(
  locale: Locale,
  key: string,
  params?: Record<string, string>,
): string {
  let str = translations[locale]?.[key] ?? translations.ja[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      str = str.replace(new RegExp(`\\{${name}\\}`, "g"), value);
    }
  }
  return str;
}

// searchParams.errorの値(未知のコードを含みうる)をそのまま鍵にすると
// 未対応コード時に"authError.xxx"のような生の鍵が表示されてしまうため、
// 辞書に存在する場合だけ文言を返す専用ヘルパーにしている。
export function translateAuthError(
  locale: Locale,
  code: string | undefined,
): string | null {
  if (!code) return null;
  const key = `authError.${code}`;
  if (key in translations[locale]) return translations[locale][key];
  if (key in translations.ja) return translations.ja[key];
  return null;
}

import { uploadRoomLogoRawImageClient } from "@/lib/uploadRoomLogo";
import { replaceRoomLogo } from "@/app/admin/actions";

export type RoomLogoUploadResult =
  | { ok: true; url: string | null }
  | { ok: false; error: string };

// ロビーの「ロゴ」のまとまり(components/AvatarSpace.tsxのhandleRoomLogo
// FileChange)と、「招待・ルーム」画面のロゴ節(components/
// AdminInviteRoomModal.tsx、2026-12追加)の両方から呼ぶ共通処理。
// アップロード(uploadRoomLogoRawImageClient)→保存(replaceRoomLogo)を
// まとめて行う。
export async function uploadAndReplaceRoomLogo(
  roomId: string,
  file: File,
): Promise<RoomLogoUploadResult> {
  try {
    const rawPath = await uploadRoomLogoRawImageClient(roomId, file);
    return await replaceRoomLogo(roomId, rawPath);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "画像のアップロードに失敗しました",
    };
  }
}

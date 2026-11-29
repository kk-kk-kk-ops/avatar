"use client";

import { useState, useTransition } from "react";
import type { AccountSummary, PlanId } from "@/lib/types";
import { PLANS } from "@/lib/types";
import { LIVEKIT_SERVERS } from "@/lib/livekitServers";
import { updateAccountLivekitServer } from "./actions";

// 自動(指定なし)を表す選択肢の値。accounts.livekit_server_pinのnullに
// 対応する(<select>はnullを値に持てないため、空文字で表す)。
const AUTO_VALUE = "";

// 契約(アカウント)一覧と、各契約を手動で固定する物理LiveKitサーバー
// (accounts.livekit_server_pin)を表示・変更する(②-b段階①)。
// 2026-11-28変更: 以前はここでlivekit_server_id(契約作成時に自動で
// 割り当てられ、常に値が入っている列)を直接書き換えていたが、②-bでは
// 「固定指定が無ければ入室のたびに自動で振り分ける」設計にするため、
// 新しい列livekit_server_pin(null可、既定null)を専用に使う
// (docs/livekit-room-placement-plan.md 4-4節)。livekit_server_idは
// 作成時点の参考表示として残す。
export default function AccountServerAssignment({
  accounts,
}: {
  accounts: AccountSummary[];
}) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-slate-500">アカウント一覧</p>
      <p className="mb-3 text-xs text-slate-400">
        契約(アカウント)ごとに、実際に接続する物理LiveKitサーバーを固定で割り当てられます。
        同一の会社・教室が複数契約している場合は、それぞれ別のサーバーへ割り当ててください
        (同じサーバーに集中すると、単一の共有回線から同時に大人数が接続した際に
        WebARENA Indigo側の通信遮断が起きるリスクがあります)。「自動(指定なし)」の
        ままなら、入室の時にその都度、空いているサーバーへ自動で振り分けられます。
      </p>
      <p className="mb-3 text-xs text-amber-600">
        ※ 今はまだ入室の時の台の選び方に使われません(段階②で使われるようになります)。
      </p>
      {accounts.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
          アカウントがありません
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] text-slate-500">
                <th className="px-3 py-2 font-semibold">名前</th>
                <th className="px-3 py-2 font-semibold">オーナー</th>
                <th className="px-3 py-2 font-semibold">プラン</th>
                <th className="px-3 py-2 font-semibold">作成日</th>
                <th className="px-3 py-2 font-semibold">作成時の割り当て(参考)</th>
                <th className="px-3 py-2 font-semibold">割り当てサーバー(固定指定)</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <AccountRow key={account.id} account={account} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AccountRow({ account }: { account: AccountSummary }) {
  const [serverPin, setServerPin] = useState(account.livekitServerPin ?? AUTO_VALUE);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value;
    setServerPin(next);
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await updateAccountLivekitServer(
        account.id,
        next === AUTO_VALUE ? null : next,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });
  };

  const createdAssignmentLabel =
    LIVEKIT_SERVERS.find((s) => s.id === account.livekitServerId)?.label ??
    account.livekitServerId ??
    "—";

  return (
    <tr className="border-b border-slate-50 last:border-0">
      <td className="px-3 py-2 text-slate-700">{account.name}</td>
      <td className="px-3 py-2 text-slate-500">{account.ownerEmail || "—"}</td>
      <td className="px-3 py-2 text-slate-500">
        {PLANS[account.plan as PlanId]?.label ?? account.plan}
      </td>
      <td className="px-3 py-2 text-slate-400">
        {new Date(account.createdAt).toLocaleDateString("ja-JP")}
      </td>
      <td className="px-3 py-2 text-slate-400">{createdAssignmentLabel}</td>
      <td className="px-3 py-2">
        <div className="flex items-center gap-2">
          <select
            value={serverPin}
            onChange={handleChange}
            disabled={pending}
            className="rounded border border-slate-300 px-2 py-1 text-xs outline-none focus:border-slate-500 disabled:opacity-60"
          >
            <option value={AUTO_VALUE}>自動(指定なし)</option>
            {LIVEKIT_SERVERS.map((server) => (
              <option key={server.id} value={server.id}>
                {server.label}
              </option>
            ))}
          </select>
          {saved && <span className="text-xs text-emerald-600">保存しました</span>}
        </div>
        {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      </td>
    </tr>
  );
}

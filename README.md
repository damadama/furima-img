# フリマ画像ダウンローダー（スマホ用Webアプリ）

メルカリ・ヤフオク・Yahoo!フリマ・ラクマ・楽天市場・オフモールの商品画像をまとめて保存するPWA。
eBay出品用に、縦長／横長の画像へ余白を足して正方形（1:1、最大1600px）に変換できます。

## 使い方
1. 商品ページのURLを貼り付けて「画像を取得」
   - Android: ホーム画面に追加すると、各アプリの「共有」メニューから直接送れます
2. 保存しない画像はタップで外す
3. 「保存の準備」→「◯枚を保存する」
   - iPhone: 共有メニューで「画像を保存」→ 写真アプリへ
   - Android: 共有メニューで「フォト」「ドライブ」など

## 構成
| ファイル | 役割 |
|---|---|
| `index.html` | アプリ本体（画面・正方形変換・保存） |
| `manifest.webmanifest` / `sw.js` / `icon-*.png` | ホーム画面追加・共有メニュー対応 |
| `supabase/functions/furima-images/index.ts` | 中継サーバー（Supabase Edge Function、プロジェクト kaigai-yushutsu）の控え。実際に動いているのはSupabase側なので、変更したらSupabaseへの再デプロイも必要 |
| `chrome-extension/` | PC用Chrome拡張（v1.5.0）。`chrome://extensions` →「パッケージ化されていない拡張機能を読み込む」でこのフォルダを選ぶ |

中継サーバー: `https://msjaxnegmzkzkfwdmesx.supabase.co/functions/v1/furima-images`
- `?url=<商品ページURL>` → 商品名と画像URL一覧（JSON）
- `?img=<画像URL>` → 画像本体（対応サイトの画像ホストのみ中継）

各サイトのページ構造が変わると取得できなくなることがあります。サイトごとの処理は `index.ts` の各関数にまとまっています。

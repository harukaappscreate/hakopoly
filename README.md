# hakopoly

HTML 1 枚で配れる、小さな 3D レトロゲームエンジンです。JavaScript で書きます。インストールは要りません。

- 画面は 320×180、64 色。網目（ディザ）で色を混ぜる、昔のゲーム機のような見た目になります
- 3D モデル（GLB 2.0）を読み込めます。貼った絵・光る色・透明・部品の動き（アニメーション）もそのまま使えます
- 音は Pyxel と同じ書き方（MML）で、Pyxel と同じ音が鳴ります。描画が重くなっても音は途切れません
- かな・カタカナのドットフォントと、スマホ用のタッチパッドが最初から入っています
- できたゲームは、外部と通信しない HTML 1 枚になります。ダブルクリックで開くだけで動きます

![STAR DRIFT の画面](images/star_drift.png)

![HAKO SHIFT の画面](images/hako_shift.png)

## 遊ぶ

**ブラウザで開くだけで遊べます：https://harukaappscreate.github.io/hakopoly/**

サンプルのゲームが 2 本入っています。どちらもこのエンジン用に作ったオリジナルです。

- `dist/star_drift.html` — **STAR DRIFT**（3D アクション）。宇宙船でリングをくぐり、クリスタルを集めます
- `dist/hako_shift.html` — **HAKO SHIFT**（3D パズル）。ロボットで箱を押して、ゴールを目指します。全 5 面

ダウンロードした HTML をそのまま開いても動きます。

**STAR DRIFT**

| 操作 | キーボード | パッド |
|---|---|---|
| 動かす | 矢印 / WASD | 十字 |
| 始める | Z / Space / Enter | A / START（画面タッチでも） |

**HAKO SHIFT**

| 操作 | キーボード | パッド |
|---|---|---|
| 動かす | 矢印 / WASD | 十字 |
| 一手もどす | Z / Space | A |
| カメラを回す | Q / E（X / C でも） | L / R（B / X でも） |
| 面をやり直す | R / V | BACK / Y |
| 次の面へ | Enter / P | START |

スマホでは、画面の下にタッチパッドが出ます。パソコンでも、画面下の `PAD` から出したり消したりできます。

## 作る

AI に下のテンプレートを渡して「これを使って○○のゲームを作って」と頼むと、動く 3D ゲームを書いてもらえます。

```js
HakoPoly.run({
  id: "my_3d_game",
  init(tp) {
    // 文字はかな・カタカナ・英数字だけ（漢字は □ になる）
    this.box = tp.box(1, 1, 1, [14, 22, 34, 41, 46, 29]);
    this.ang = 0;
    this.x = 0;
    tp.bgm([
      "T140 @1 Q85 V90 O4 L8 [C E G >C <G E]2",
      "T140 @0 Q90 V85 O3 L4 [C G C G]2",
    ]);
  },
  update(tp) {
    this.ang += tp.dt * 1.8;
    if (tp.btn("left")) this.x -= 3 * tp.dt;
    if (tp.btn("right")) this.x += 3 * tp.dt;
    if (tp.btnp("a")) tp.sfx("T200 @1 V100 O5 L16 C E G");
  },
  draw(tp) {
    tp.cls(1);
    tp.cam([0, 1.8, 4.5], [0, 0, 0]);
    tp.mesh(this.box, { pos: [this.x, 0, 0], rot: [0.4, this.ang, 0] });
    tp.text(8, 8, "こんにちは 3D!", 10);
  },
});
```

### 自分のゲームを HTML 1 枚にする

フォルダを 1 つ作り、`game.js` と、使う GLB を入れた `assets` フォルダを置きます。

```
my_game/
  game.js
  assets/
    chest.glb
```

次のコマンドで、HTML 1 枚ができます（Node.js が要ります）。

```sh
node scripts/build_single_html.mjs my_game --title "MY GAME"
```

`my_game/my_game.html` ができます。名前を変えるときは `--out 名前.html` を付けます。`assets` の GLB は HTML の中に入り、`game.js` から `globalThis.__HAKOPOLY_ASSETS__["chest.glb"]` で読めます（`tp.loadGlb()` に渡します）。

何も付けずに `node scripts/build_single_html.mjs` とすると、サンプル 2 本（`samples/`）を `dist/` に作り直します。

### 使える命令（`tp`）

| 機能 | 書き方 | 説明 |
|---|---|---|
| 画面を消す | `tp.cls(色)` | 0〜63 の色で塗る |
| カメラ | `tp.cam([ex,ey,ez], [tx,ty,tz], [0,1,0], fov)` | 見る場所・見る先・画角（ふつうは 58°） |
| 光 / 霧 | `tp.light(dx,dy,dz, amb)` / `tp.fog(c, near, far)` | 光の向きと明るさ、遠くを霧で隠す |
| GLB を読む | `const m = tp.loadGlb(base64OrBytes)` | GLB 2.0 の形と色、貼った絵、光る色、透明、部品の動き。`m.anims` に動きの一覧、`m.ready` は絵の準備ができたら終わる Promise |
| 基本の形 | `tp.box(sx,sy,sz,c)` / `tp.sphere(r,10,7,c)` / `tp.plane(w,d,c1,c2)` | 箱・球・床 |
| 3D で描く | `tp.mesh(m, { pos:[x,y,z], rot:[rx,ry,rz], scale:1, color, unlit, wireframe, doubleSided })` | 形を置いて描く。画面の外の形は描かずに飛ばす |
| 動かして描く | `tp.mesh(m, { anim: "open", time: t, loop: false })` | GLB の動き（名前か番号）を `t` 秒の姿で描く。ふつうはくり返し、`loop: false` で最後の姿で止まる |
| 3D の線 / 点 | `tp.line3(a, b, c)` / `tp.dot3(p, r, c)` | |
| 2D の図形 | `tp.rect(x,y,w,h,c)` / `tp.rectb(...)` / `tp.line(...)` / `tp.circ(...)` | スコアなどの表示に |
| 文字 | `tp.text(x, y, "スコア 100", 10)` | かな・カタカナは 8×8、英数字は 6×6 |
| ボタン | `tp.btn("left")` / `tp.btnp("a")` / `tp.ptr` | キーボード・タッチパッド・ゲームパッド共通。`left/right/up/down/a/b/x/y/l/r/start/reset` |
| 音 | `tp.bgm([ch0,ch1,ch2,ch3])` / `tp.sfx(mml)` / `tp.stopBgm()` | Pyxel と同じ MML。曲は 4 チャンネルまで |
| 曲の用意 | `tp.prepareBgm([ch0,ch1,ch2,ch3])` | 曲を先に作っておく。`init` で呼ぶと、あとの `tp.bgm()` がすぐ鳴る |
| セーブ | `tp.save({ best: 100 })` / `tp.load({ best: 0 })` | ブラウザに保存する |
| GLB の差し替え | `tp.onGlbDrop((buf, name) => { ... })` | 画面に `.glb` をドロップしたとき |

### 音が途切れない仕組み

ふつうのブラウザゲームは、1 コマの描画が重くなると音がブツブツ切れます。hakopoly は、鳴らす前に MML から音の波形を全部作り、ブラウザの音の係に渡して鳴らします。描画とは別に鳴るので、1 コマが 40 ミリ秒かかるほど重くなっても、音は途切れません。

## できないこと・注意

- **漢字は表示できません。** フォントは英数字・記号 95 字と、ひらがな・カタカナ・記号 269 字です。入っていない字は □ になります。AI に頼むときは「文字はかなと英数字で」と伝えてください
- **曲は、鳴らす前に全部作ります。** 作っている間（2 分の曲で約 0.4 秒）はゲームが止まります。長い曲は `init` で `tp.prepareBgm()` を呼んで、先に作っておいてください
- BGM は、いちばん長いチャンネルの長さでくり返します
- GLB の動きは、部品ごとの位置・回転・大きさだけです。ボーン（スキン）や形の変形（モーフ）は動きません
- 貼った絵は 64 色にします。長い辺が 512 ドットより大きい絵は 512 ドットに縮めます（ぼかさずに縮めます）
- 半透明は色を混ぜずに、網目で透かします。「切り抜き」（MASK）は透明なところを描きません
- 光る色（emissive）を持つ部品は、光や影に関係なく元の色で描きます
- 絵の準備ができるまで（ふつうは 0.1 秒以内）、絵を貼った部品は描きません。`m.ready` を待つと確実です
- 1 枚にまとめた HTML の先頭には、ライセンスの表示がコメントで入ります。配るときは消さないでください

## Pyxel Cube との関係

Pyxel 3.0 には、公式のレトロ 3D エンジン「Pyxel Cube」（Python）があります。Python で 3D ゲームを作るなら、Pyxel Cube がおすすめです。

hakopoly は、「JavaScript で書いて、HTML 1 枚で配りたい」ときのために作った、別の小さなエンジンです。Pyxel Cube のコードは使っていません。音の処理だけ、Pyxel 3.0.5 から JavaScript に移しています。

## 確かめたこと

- エンジン本体は 65,188 バイト（64 KB = 65,536 バイト以下）。サンプルの HTML は 1 本 129 KB 以下で、外部への通信はなし
- サンプルの曲と効果音 4 つを、Pyxel 3.0.5 の `Sound.save()` / `Music.save()` で書き出した音と比べて、長さが同じ、音量の差が 0.03〜0.34 dB
- 1 コマ 40 ミリ秒の重さで描いても、音の途切れが 0
- パソコンの Chrome（Linux）で、CPU を 4 倍遅くしても 1 コマの描画は真ん中で 2.6〜3.4 ミリ秒（2 回測った範囲）
- hakobench で作った宝箱の GLB（`verify/assets/test_chest.glb`）で、ふたが開く・回る動き、光る宝石、半透明の窓、切り抜きの格子、貼った絵の光と霧を確かめたこと。絵は 1 枚につき 1 回だけ読み込むこと（Chrome）
- カメラの後ろに置いた形は何も描かないこと。色だけの形の見た目は前と同じこと（サンプルの GLB 6 個と基本の形を、いろいろな向き・霧ありで描いて 1 ドットずつ比べた）
- HAKO SHIFT の全 5 面がクリアできること（最短 3 / 8 / 12 / 14 / 17 手）
- 幅 1400 / 1024 / 390（スマホ幅）で表示が崩れないこと、HTML を直接開いても動くこと

確かめ方は `verify/` に入っています（Node.js と、Pyxel 3.0.5・numpy の入った Python、Google Chrome で動きます）。

```sh
node verify/verify_engine.mjs
python3 verify/verify_audio_pyxel305.py
node verify/verify_chrome.cjs
```

## ライセンス

- このエンジンのコードは MIT License です（`LICENSE`、Copyright (c) 2026 haruka_apps）。
- 音を Pyxel と同じにするため、Pyxel 3.0.5（MIT License、Copyright (c) 2018-2026 Takashi Kitao）の音の処理を JavaScript に移しています。詳しくは `THIRD_PARTY_NOTICES.md` を見てください。
- フォントは [haruka-apps-font](https://github.com/harukaappscreate/haruka-apps-font)、タッチパッドは [web-game-vpad](https://github.com/harukaappscreate/web-game-vpad) の `vpad-pyxel-dpad.js` をそのまま入れています（どちらも MIT、同じ作者）。
- サンプルのゲーム 2 本と、その 3D モデル・曲は、このエンジンのために作ったオリジナルです。
- Pyxel の公式のエンジンではありません。
- 無保証です。自己責任でお使いください。

---

## English

hakopoly is a tiny retro 3D game engine for the browser. You write games in JavaScript, and each game becomes a single HTML file that makes no network requests.

- 320×180 screen, 64 colors with ordered (Bayer) dithering, software Z-buffer.
- Loads GLB 2.0 models: shape, colors, textures (lit and fogged like plain colors), emissive, BLEND (screen-door dither) and MASK, doubleSided, and node translation / rotation / scale animations (`tp.mesh(m, { anim: "open", time: t, loop: false })`). No skinning or morph targets. Textures keep up to 512 px on the longer side (nearest sampling) and are decoded once per image.
- Meshes and parts outside the view are skipped.
- Build your own game into one HTML file: put `game.js` and `assets/*.glb` in a folder, then run `node scripts/build_single_html.mjs my_game --title "MY GAME"` (optional `--out file.html`). GLB files are available as `globalThis.__HAKOPOLY_ASSETS__["name.glb"]`.
- Sound uses Pyxel MML and matches Pyxel 3.0.5's output. Music and effects are rendered ahead of time and played by the browser's audio thread, so they keep playing even when a frame takes 40 ms.
- Built-in Japanese kana / ASCII bitmap font and a touch gamepad for phones.
- Two original sample games: STAR DRIFT (3D action) and HAKO SHIFT (3D puzzle, 5 stages). Play them at https://harukaappscreate.github.io/hakopoly/
- Limits: no kanji (missing characters show as □); songs are rendered before playing (call `tp.prepareBgm()` in `init` for long songs).

Pyxel 3.0 has its own official retro 3D engine, Pyxel Cube (Python). If you write Python, use Pyxel Cube. hakopoly is a separate small engine for JavaScript and single-file HTML games. It does not use Pyxel Cube's code; only the sound code is a JavaScript port of Pyxel 3.0.5.

License: MIT (Copyright (c) 2026 haruka_apps). The sound code is ported from Pyxel 3.0.5 (MIT, Takashi Kitao; see `THIRD_PARTY_NOTICES.md`). The font and touch gamepad come from haruka-apps-font and web-game-vpad (MIT, same author). This is not an official Pyxel engine. No warranty; use it at your own risk.

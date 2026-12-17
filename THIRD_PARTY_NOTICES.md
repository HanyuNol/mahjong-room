# 第三方声明

本项目使用以下第三方软件/资源，其许可证与版权声明随附如下。

## gb-mahjong-js 2.2.1

- 用途：国标麻将 82 番算番（81 个牌型番种 + 花牌每张 1 番；仅使用其纯 JavaScript `lib/api` / `lib/solver/fan-rules`，不加载 Node 原生 bridge）
- 来源：https://github.com/tziakcha-stats/gb-mahjong-js
- 许可证：MIT

```text
The MIT License (MIT)

Copyright (c) 2026 Choimoe <qwq.shq@gmail.com> (https://github.com/Choimoe)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## mahjong-tiles 牌面素材

- 用途：`apps/web/public/tiles/` 下的 42 张麻将牌面 PNG（34 张普通牌 + 8 张花牌，272×360，透明背景带牌身），前端通过 `apps/web/src/ui/TileFace.tsx` 展示，随 Web 构建离线打包；牌背由本项目自绘
- 仓库：https://github.com/zddd312/mahjong-tiles
- 上游来源：
  - lietxia/mahjong_graphic — https://github.com/lietxia/mahjong_graphic
  - I.Mahjong by 內木一郎，基于 GL-MahjongTile (Gutenberg Labo) — https://github.com/SyaoranHinata/I.Mahjong
- 许可证：M+ 字型授权条款（可自由使用、复制、分发、修改，商用或非商用均可，不作保证）

```text
本素材沿用两个来源共同采用的「M+ 字型授权条款」发布。

這些字型爲自由軟件，您可以自由使用、複製和分發它。不論是否修改過它，不論作爲商業使用還是作爲非商業性使用，都是許可的。我們按照這些字型的「現狀」釋出它們，然而我們並無責任確保這一點。

These fonts are free softwares. Unlimited permission is granted to use, copy, and distribute it, with or without modification, either commercially and noncommercially. THESE FONTS ARE PROVIDED "AS IS" WITHOUT WARRANTY.

これらのフォントはフリー（自由な）ソフトウエアです。あらゆる改変の有無に関わらず、また商業的な利用であっても、自由にご利用、複製、再配布することができますが、全て無保証とさせていただきます。

（条款原文里的「字型」在这里指本仓库中的牌面图片与 SVG 源文件。）

来源 / Sources:
- lietxia/mahjong_graphic — https://github.com/lietxia/mahjong_graphic
- I.Mahjong by 內木一郎, based on GL-MahjongTile (Gutenberg Labo) — https://github.com/SyaoranHinata/I.Mahjong
```

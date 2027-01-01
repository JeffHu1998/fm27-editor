# 项目与第三方说明

本工具由 **GPT-6.3 Astra** 生成。

本工具与 Sports Interactive 和 SEGA 无隶属关系。游戏名称和商标归各自权利人所有。便携包不含游戏、存档或游戏美术素材。

## 评分来源

默认评分权重取自《球员打分权重》v20261225 的「权重表 Weights」。门将权重和旧版模板的分段加分来自哔哩哔哩 UP 主 **[Charlotte1010202](https://space.bilibili.com/119659)** 分享的「球员属性强度排行」。本项目实现评分和性价比计算。感谢作者分享数据。

## 运行环境与格式参考

便携版使用 Electron 45.7.0 及其内置的 Chromium 和 Node.js。许可见便携包中的 LICENSE.electron.txt、LICENSES.chromium.html 以及 [Node.js 的许可说明](https://github.com/nodejs/node/blob/v24.23.0/LICENSE)。构建工具及依赖版本见 package-lock.json。

存档格式研究参考 [Gilet 的 FM26 格式说明](https://github.com/fifteen15-labs/gilet/blob/main/docs/SAVE_FORMAT.md)、[国籍编号对照](https://github.com/fifteen15-labs/gilet/blob/main/crates/fm-save/src/person.rs) 和 [FM27 字段研究](https://github.com/barak14/fm-editor/blob/main/docs/fm27/memory-layout.md)。存档格式可能随游戏版本改变，估算仅供参考。

## 项目许可

原创代码和文档采用 [MIT 许可证](LICENSE)。第三方组件遵循各自的许可证。数据和素材归原权利人所有。

存档和合同读取还参考了 [fmsave 0.23.0](https://github.com/rhiever/fmsave)。此库仅用于开发比对，未随便携版分发。

```text
MIT License

Copyright (c) 2026 Randal S. Olson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## FM27 Scout — RCA

core/ability.js adapts the position weights and calculation from https://github.com/shlk20/fm27-scout-code/blob/main/crates/fm27-core/src/ability.rs (community research https://www.playgm.cc/thread-986285-1-1.html).

    MIT License

    Copyright (c) 2026 FM27 Scout contributors

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

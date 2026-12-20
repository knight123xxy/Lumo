# Lumo 桌面版

Lumo 是一款面向视频创作的桌面应用。你可以在同一个项目里整理素材、编排画面，并通过对话辅助创作。

[查看可下载的版本](https://github.com/knight123xxy/Lumo/releases)

## 下载与安装

1. 打开 Releases，选择最新正式版，展开 **Assets**。如果列表为空，表示当前暂无可下载的安装包。
2. 按系统和处理器架构选择安装包。Windows 使用 `.exe`，macOS 使用 `.pkg`，Linux 使用 `.deb`。Mac 可在“关于本机”中查看芯片，Apple 芯片选 `arm64`，Intel 选 `x64`。
3. 下载同一版本的 `SHA256SUMS`。核对对应文件的 SHA-256，确认一致后再安装。升级前请先保存项目，备份工作目录。

GitHub 自动生成的 **Source code (zip)** 和 **Source code (tar.gz)** 仅包含本页说明。请使用 Assets 中的安装包。

## 校验下载文件

在下载目录打开终端，将命令中的文件名替换为实际文件名。

**Windows PowerShell**

```powershell
Get-FileHash -Algorithm SHA256 -Path ".\安装包文件名.exe"
```

**macOS**

```sh
shasum -a 256 "安装包文件名.pkg"
```

**Linux**

```sh
sha256sum "安装包文件名.deb"
```

如果校验值不一致，请勿运行文件。请重新从本仓库下载。

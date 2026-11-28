# 猫视频目录

把视频文件直接放进这个目录，后端会自动发现：

```text
backend/videos/
├── 可爱小猫.mp4
├── 猫咪打滚.mp4
└── 猫咪打滚.webp      # 可选：同名封面（webp / jpg / jpeg / png）
```

- 支持的视频格式：`mp4`、`m4v`、`webm`、`mov`，推荐 **H.264 + AAC 的 MP4**
- 文件名就是视频标题，`_` 和 `-` 会显示成空格
- 封面可选：与视频同名、扩展名不同即可
- `GET /api/videos` 返回随机顺序的视频清单
- `GET /videos/<文件名>` 返回视频，支持 `Range`，可拖动进度
- 目录位置可用 `SPCAT_VIDEO_DIR` 覆盖

小程序真机调试时，视频域名还要加入微信后台的 **request / downloadFile 合法域名**。

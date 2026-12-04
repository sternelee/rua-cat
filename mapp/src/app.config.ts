export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/index/index',
    'pages/index-landscape/index',
    'pages/spcat/index'
    // 猫视频过不了审：页面先不注册（代码保留，过审后加回来）
    // 'pages/videos/index'
  ],
  // 刷猫挑战页面放进分包，素材由后端提供，主包保持轻量
  subPackages: [
    {
      root: 'packages/brush',
      // 注意：路径要带最后一层 index，和 src/packages/brush/pages/index/index.tsx 对齐
      pages: ['pages/index/index']
    },
    // 喵喵小屋随猫视频一起下架：分包不注册就不进包（three-platformize 也不会被打进去），
    // 过审后把这段和首页入口一起恢复。
    // {
    //   root: 'packages/room',
    //   pages: ['pages/index/index']
    // },
    {
      root: 'packages/catomino',
      // 猫咪拼拼乐（20 关关卡数据 + 2D canvas 引擎，单独分包）
      pages: ['pages/index/index']
    }
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#fbf5ec',
    navigationBarTitleText: '猫咪小游戏',
    navigationBarTextStyle: 'black'
  },
  lazyCodeLoading: 'requiredComponents'
})

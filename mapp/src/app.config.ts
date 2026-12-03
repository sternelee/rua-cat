export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/index/index',
    'pages/index-landscape/index',
    'pages/spcat/index',
    'pages/videos/index'
  ],
  // 刷猫挑战页面放进分包，素材由后端提供，主包保持轻量
  subPackages: [
    {
      root: 'packages/brush',
      // 注意：路径要带最后一层 index，和 src/packages/brush/pages/index/index.tsx 对齐
      pages: ['pages/index/index']
    },
    {
      root: 'packages/room',
      // 喵喵小屋（three-platformize 体量不小，同样放分包）
      pages: ['pages/index/index']
    },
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

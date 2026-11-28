export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/index/index',
    'pages/spcat/index',
    'pages/videos/index'
  ],
  // 刷猫（Brush Nooli）页面放进分包，素材由后端提供，主包保持轻量
  subPackages: [
    {
      root: 'packages/brush',
      // 注意：路径要带最后一层 index，和 src/packages/brush/pages/index/index.tsx 对齐
      pages: ['pages/index/index']
    }
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#fbf5ec',
    navigationBarTitleText: '撸猫 · 红薯猫',
    navigationBarTextStyle: 'black'
  },
  lazyCodeLoading: 'requiredComponents'
})

export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/index/index',
    'pages/spcat/index'
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#fbf5ec',
    navigationBarTitleText: '撸猫 · 红薯猫',
    navigationBarTextStyle: 'black'
  },
  lazyCodeLoading: 'requiredComponents'
})

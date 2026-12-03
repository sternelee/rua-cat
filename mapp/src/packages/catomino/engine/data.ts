/**
 * Catomino 数据表：8 种猫咪性格（TRAIT_META）+ 20 个手工关卡（LEVELS）。
 *
 * 原样搬运自单文件网页版 index.html，只补了类型，字段和原版一一对应：
 * - 坐标一律是 [row, col]（startOffset 例外，见下）；
 * - startOffset 是「棋盘外的初始位置」，单位是格子，会被乘上 cellSize 再加到棋盘原点；
 * - prePlaced 的猫开局就在棋盘上，startOffset 直接当 [row, col] 用；
 * - expansion.cells 是猫窝扩展格在 8×8 坐标系里的位置，placed 由运行时改写。
 */

export type Trait = 'grumpy' | 'noisy' | 'sun' | 'foodie' | 'buddy' | 'basket' | 'toy' | 'chill'

export type Theme = 'living' | 'cozy' | 'beach'

/** [row, col]；用 number[] 而不是元组，方便和 JSON 形状的数据对齐 */
export type Cell = number[]

export interface TraitMeta {
  label: string
  color: string
  bg: string
  icon: string
  desc: string
}

export const TRAIT_META: Record<Trait, TraitMeta> = {
  grumpy: {
    label: '脾气暴躁',
    color: '#ef4444',
    bg: '#fee2e2',
    icon: '💢',
    desc: '绝不与【话痨/吵闹】猫咪相邻，否则会生气炸毛并把对方弹飞！',
  },
  noisy: {
    label: '吵闹话痨',
    color: '#f59e0b',
    bg: '#fef3c7',
    icon: '📢',
    desc: '爱叫又活泼，靠近【脾气暴躁】的猫咪会立刻引发冲突。',
  },
  sun: {
    label: '日光浴控',
    color: '#eab308',
    bg: '#fef9c3',
    icon: '☀️',
    desc: '至少有一格身体必须晒在温暖的阳光格上才会呼噜。',
  },
  foodie: {
    label: '贪吃鬼',
    color: '#ec4899',
    bg: '#fce7f3',
    icon: '🐟',
    desc: '必须压在或紧挨着小鱼干格才能安心睡觉。',
  },
  buddy: {
    label: '贴贴搭子',
    color: '#8b5cf6',
    bg: '#ede9fe',
    icon: '💜',
    desc: '非常粘人，必须与指定的猫咪搭档四向相邻贴贴！',
  },
  basket: {
    label: '篮筐控',
    color: '#10b981',
    bg: '#d1fae5',
    icon: '🧺',
    desc: '必须至少有一格身体窝在扩展出来的舒适猫窝垫上。',
  },
  toy: {
    label: '玩具控',
    color: '#0ea5e9',
    bg: '#e0f2fe',
    icon: '🧶',
    desc: '想把毛线球/沙滩球抱在怀里或紧挨着它睡。',
  },
  chill: {
    label: '淡定随和',
    color: '#64748b',
    bg: '#f1f5f9',
    icon: '😌',
    desc: '性格温和不挑剔，只要能塞进格子就满足！',
  },
}

export interface CatDef {
  id: string
  name: string
  /** 相对格子，[[dr, dc], ...]；第一个格子当脑袋 */
  shape: Cell[]
  coat: string
  belly: string
  stripe: string | null
  /** 三花斑点两个颜色；有 calico 就不画 stripe */
  calico?: string[]
  /** 围巾颜色 */
  scarf?: string
  eyes: string
  trait: Trait
  /** 贴贴搭档的另一半 */
  buddyId?: string
  /** 喵叫基频 */
  voiceFreq: number
  startOffset: number[]
  prePlaced?: boolean
}

export interface ClutterDef {
  id: string
  icon: string
  label: string
  row: number
  col: number
}

export interface ExpansionDef {
  id: string
  label: string
  cells: Cell[]
  startOffset: number[]
  placed: boolean
}

export interface LevelDef {
  id: number
  title: string
  subtitle: string
  theme: Theme
  /** 障碍格上的图标与踩到后的提示文案 */
  hazardIcon?: string
  hazardMsg?: string
  rows: number
  cols: number
  sunCells: Cell[]
  foodCells: Cell[]
  toyCells: Cell[]
  hazardCells: Cell[]
  clutter: ClutterDef[]
  expansion: ExpansionDef | null
  hint: string
  cats: CatDef[]
}

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    title: "阳光粉红地毯（预告片同款）",
    subtitle: "重现预告片经典 4×4 谜题：别让暴躁炭灰猫挨着吵闹橘猫！",
    theme: "living",
    rows: 4,
    cols: 4,
    sunCells: [[0,2],[0,3],[1,3]],
    foodCells: [],
    toyCells: [],
    hazardCells: [],
    clutter: [],
    expansion: null,
    hint: "预告片里玩家一直把橘猫 Cheddar 塞进 (1,2) 空位却被炭灰猫 Grumpkin 弹出！试着点「↻ 旋转」把黑长猫 Shadow 转成横放、拖到最底行，再把 Grumpkin 移到左上角，让 Cheddar 远离它吧。",
    cats: [
      { id: "shadow", name: "Shadow 黑长猫", shape: [[0,0],[1,0],[2,0],[3,0]], coat: "#1e1b24", belly: "#2d2836", stripe: null, eyes: "#fbbf24", trait: "chill", voiceFreq: 310, startOffset: [5,0.2] },
      { id: "grumpkin", name: "Grumpkin 炭灰猫", shape: [[0,0],[1,0],[2,0],[2,1]], coat: "#4a4443", belly: "#625a58", stripe: "#363130", eyes: "#f97316", trait: "grumpy", voiceFreq: 240, startOffset: [-1.7,2.8] },
      { id: "mochi", name: "Mochi 蓝围巾三花", shape: [[0,0],[1,0],[1,1],[2,1]], coat: "#fff7ed", belly: "#ffffff", stripe: null, calico: ["#d97706","#292524"], scarf: "#38bdf8", eyes: "#3a261d", trait: "chill", voiceFreq: 460, startOffset: [1,2], prePlaced: true },
      { id: "pebble", name: "Pebble 灰虎斑", shape: [[0,0],[0,1],[1,1]], coat: "#c4c2be", belly: "#e7e5e4", stripe: "#8c8a85", eyes: "#4d7c0f", trait: "sun", voiceFreq: 510, startOffset: [-1.4,-0.3] },
      { id: "cheddar", name: "Cheddar 小橘胖", shape: [[0,0]], coat: "#f59e0b", belly: "#fde68a", stripe: "#b45309", eyes: "#2563eb", trait: "noisy", voiceFreq: 660, startOffset: [1.5,-1.2] },
    ]
  },
  {
    id: 2,
    title: "凌乱卧室与小鱼干",
    subtitle: "先拖走挡路的拖鞋杂物，再满足吃货与晒太阳的小家伙们！",
    theme: "living",
    rows: 4,
    cols: 4,
    sunCells: [[0,0],[0,1],[1,0]],
    foodCells: [[3,3]],
    toyCells: [],
    hazardCells: [],
    clutter: [
      { id: "slipper1", icon: "🩴", label: "拖鞋", row: 1, col: 1 },
      { id: "slipper2", icon: "🧦", label: "袜子", row: 2, col: 2 },
    ],
    expansion: null,
    hint: "先把拖鞋和袜子拖到地毯外面！然后让 Sunny 晒太阳（左上），Pickles（暴躁）放左下，Yuzu（吵闹）放右上，Biscuit（2×2）压住右下角的小鱼干。",
    cats: [
      { id: "sunny", name: "Sunny 奶油条", shape: [[0,0],[0,1],[0,2]], coat: "#fde047", belly: "#fef9c3", stripe: "#eab308", eyes: "#713f12", trait: "sun", voiceFreq: 540, startOffset: [-1.8,-0.2] },
      { id: "biscuit", name: "Biscuit 饼干胖", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#d97706", belly: "#fed7aa", stripe: "#9a3412", eyes: "#3a261d", trait: "foodie", voiceFreq: 370, startOffset: [4.8,2.2] },
      { id: "pickles", name: "Pickles 墨绿虎斑", shape: [[0,0],[1,0],[1,1]], coat: "#526058", belly: "#75877d", stripe: "#333d37", eyes: "#facc15", trait: "grumpy", voiceFreq: 250, startOffset: [-1.8,2.5] },
      { id: "yuzu", name: "Yuzu 柚子吵吵", shape: [[0,0],[1,0]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 690, startOffset: [4.8,0.2] },
      { id: "socks", name: "Socks 奶牛 T 猫", shape: [[0,0],[0,1],[0,2],[1,1]], coat: "#334155", belly: "#f8fafc", stripe: null, eyes: "#38bdf8", trait: "chill", voiceFreq: 410, startOffset: [1,-1.5] },
    ]
  },
  {
    id: 3,
    title: "猫窝扩展与贴贴搭档",
    subtitle: "格子不够大？把旁边的【舒适猫窝】拖到棋盘下缘扩展空间！",
    theme: "cozy",
    rows: 3,
    cols: 4,
    sunCells: [],
    foodCells: [],
    toyCells: [],
    hazardCells: [],
    clutter: [],
    expansion: { id: "basket", label: "舒适猫窝", cells: [[3,1],[3,2]], startOffset: [-1.8,2.2], placed: false },
    hint: "先将左下角的【舒适猫窝】拖到棋盘底部发光虚线处扩展出 2 个格子！Boba 与 Latte 必须贴贴相邻，Wasabi 必须至少有一格踩在猫窝里。",
    cats: [
      { id: "boba", name: "Boba 珍珠波点", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#3f3f46", belly: "#e4e4e7", stripe: "#18181b", eyes: "#fbbf24", trait: "buddy", buddyId: "latte", voiceFreq: 440, startOffset: [-1.8,-0.1] },
      { id: "latte", name: "Latte 奶茶长条", shape: [[0,0],[1,0],[2,0]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "boba", voiceFreq: 480, startOffset: [4.8,-0.2] },
      { id: "wasabi", name: "Wasabi 芥末卷", shape: [[0,0],[0,1],[1,1],[1,2]], coat: "#84a98c", belly: "#cad2c5", stripe: "#52796f", eyes: "#f59e0b", trait: "basket", voiceFreq: 390, startOffset: [4.8,2] },
      { id: "pip", name: "Pip 小白团", shape: [[0,0],[1,0],[1,1]], coat: "#f8fafc", belly: "#ffffff", stripe: null, eyes: "#ec4899", trait: "chill", voiceFreq: 590, startOffset: [1.5,-1.4] },
    ]
  },
  {
    id: 4,
    title: "沙滩浴巾与调皮螃蟹",
    subtitle: "小心右上角横行的小螃蟹！别让猫咪踩上去受惊吓，也别让吵闹猫靠近暴躁猫。",
    theme: "beach",
    rows: 4,
    cols: 4,
    sunCells: [[3,0],[3,1]],
    foodCells: [],
    toyCells: [[2,2]],
    hazardCells: [[0,3]],
    clutter: [],
    expansion: null,
    hint: "右上角 (0,3) 有螃蟹，不能放猫！把 Mango（吵闹）放左上 2×2，Coco（日光浴）放左下 2×2，Pearl（1×3）竖放在第 3 列压住沙滩球，Stormy（暴躁 L4）放右下角完美避开螃蟹和 Mango。",
    cats: [
      { id: "mango", name: "Mango 芒果吵吵", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fbbf24", belly: "#fef3c7", stripe: "#d97706", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 640, startOffset: [-1.8,0] },
      { id: "coco", name: "Coco 椰子晒晒", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#92400e", belly: "#fde68a", stripe: null, eyes: "#facc15", trait: "sun", voiceFreq: 360, startOffset: [-1.8,2.3] },
      { id: "pearl", name: "Pearl 珍珠玩球", shape: [[0,0],[1,0],[2,0]], coat: "#f1f5f9", belly: "#ffffff", stripe: "#cbd5e1", eyes: "#0ea5e9", trait: "toy", voiceFreq: 520, startOffset: [4.8,0] },
      { id: "stormy", name: "Stormy 暴躁闪电", shape: [[0,0],[1,0],[2,0],[2,1]], coat: "#475569", belly: "#94a3b8", stripe: "#1e293b", eyes: "#ef4444", trait: "grumpy", voiceFreq: 230, startOffset: [4.8,2.1] },
    ]
  },
  {
    id: 5,
    title: "大团圆：挑剔猫咪全家福",
    subtitle: "4×5 客厅终极挑战！清理杂物，同时满足所有猫咪的怪癖。",
    theme: "living",
    rows: 4,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [[2,4]],
    toyCells: [],
    hazardCells: [],
    clutter: [
      { id: "book", icon: "📘", label: "绘本", row: 1, col: 2 },
      { id: "yarn", icon: "🧶", label: "乱毛线", row: 2, col: 3 },
    ],
    expansion: null,
    hint: "先清掉绘本和毛线！Miso 横放最顶排左侧晒太阳；Cheddar（吵闹）放右上角；Nori（暴躁）放左下角远离 Cheddar；Boba 与 Latte 贴贴；Pepper 盖住右下小鱼干。",
    cats: [
      { id: "miso", name: "Miso 味噌长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#eab308", belly: "#fef08a", stripe: "#ca8a04", eyes: "#3a261d", trait: "sun", voiceFreq: 450, startOffset: [0.5,-1.35] },
      { id: "cheddar5", name: "Cheddar 小橘吵吵", shape: [[0,0],[1,0]], coat: "#f59e0b", belly: "#fde68a", stripe: "#b45309", eyes: "#2563eb", trait: "noisy", voiceFreq: 670, startOffset: [5.7,-0.2] },
      { id: "nori", name: "Nori 海苔暴躁猫", shape: [[0,0],[1,0],[2,0],[2,1]], coat: "#1f2937", belly: "#374151", stripe: null, eyes: "#f97316", trait: "grumpy", voiceFreq: 245, startOffset: [-1.8,1.5] },
      { id: "boba5", name: "Boba 珍珠波点", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#57534e", belly: "#d6d3d1", stripe: "#292524", eyes: "#fbbf24", trait: "buddy", buddyId: "latte5", voiceFreq: 430, startOffset: [-1.8,-0.3] },
      { id: "latte5", name: "Latte 奶茶长条", shape: [[0,0],[0,1],[0,2]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "boba5", voiceFreq: 490, startOffset: [1.2,4.45] },
      { id: "pepper", name: "Pepper 贪吃三花", shape: [[0,0],[1,0],[1,1]], coat: "#fca5a5", belly: "#fff1f2", stripe: null, calico: ["#1f2937","#f59e0b"], eyes: "#3a261d", trait: "foodie", voiceFreq: 530, startOffset: [5.7,2] },
    ]
  },
  {
    id: 6,
    title: "阁楼日光浴室",
    subtitle: "4×5 暖阳木屋：让暴躁猫远离话痨，同时撮合贴贴搭档！",
    theme: "cozy",
    rows: 4,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [[3,4]],
    toyCells: [],
    hazardCells: [],
    clutter: [],
    expansion: null,
    hint: "Matcha 晒太阳放左上角，Kiwi 吵吵放右上排，Oreo（暴躁）放左下角远离 Kiwi，Sesame 与 Milk 放中间贴贴，Mochi6 压住右下小鱼干！",
    cats: [
      { id: "matcha6", name: "Matcha 抹茶太阳", shape: [[0,0],[0,1],[1,0]], coat: "#86efac", belly: "#dcfce7", stripe: "#22c55e", eyes: "#14532d", trait: "sun", voiceFreq: 490, startOffset: [-1.8,-0.2] },
      { id: "kiwi6", name: "Kiwi 奇异果吵吵", shape: [[0,0],[0,1],[0,2]], coat: "#f59e0b", belly: "#fef3c7", stripe: "#b45309", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 680, startOffset: [1.4,-1.25] },
      { id: "sesame6", name: "Sesame 黑芝麻", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#3f3f46", belly: "#d4d4d8", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "milk6", voiceFreq: 410, startOffset: [-1.8,1.8] },
      { id: "milk6", name: "Milk 牛奶折耳", shape: [[0,0],[0,1],[1,0]], coat: "#f8fafc", belly: "#ffffff", stripe: "#cbd5e1", eyes: "#38bdf8", trait: "buddy", buddyId: "sesame6", voiceFreq: 520, startOffset: [5.5,-0.1] },
      { id: "oreo6", name: "Oreo 暴躁奥利奥", shape: [[0,0],[1,0],[1,1],[1,2]], coat: "#1e293b", belly: "#f1f5f9", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 240, startOffset: [0.8,4.3] },
      { id: "taro6", name: "Taro 芋泥吃货", shape: [[0,0],[1,0],[1,-1]], coat: "#c084fc", belly: "#f3e8ff", stripe: "#9333ea", eyes: "#3b0764", trait: "foodie", voiceFreq: 460, startOffset: [5.5,2] },
    ]
  },
  {
    id: 7,
    title: "双倍猫窝大扩展",
    subtitle: "先拖入【舒适猫窝】扩展出底部 2 格，再安顿 6 只挑剔猫咪！",
    theme: "living",
    rows: 4,
    cols: 4,
    sunCells: [[0,1],[0,2]],
    foodCells: [],
    toyCells: [[2,2]],
    hazardCells: [],
    clutter: [],
    expansion: { id: "basket7", label: "舒适猫窝", cells: [[4,1],[4,2]], startOffset: [-1.9,2.8], placed: false },
    hint: "先将【舒适猫窝】拖到棋盘底部的虚线框内！Pudding 横放最顶排晒太阳，Muffin 吵吵放第二行左侧，Pumpkin（暴躁）放右下角远离 Muffin，Mint 踩进猫窝里。",
    cats: [
      { id: "pudding7", name: "Pudding 布丁长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#eab308", eyes: "#713f12", trait: "sun", voiceFreq: 470, startOffset: [0.1,-1.25] },
      { id: "muffin7", name: "Muffin 松饼吵吵", shape: [[0,0],[0,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 660, startOffset: [-1.7,-0.2] },
      { id: "cloud7", name: "Cloud 云朵卷", shape: [[0,0],[0,1],[1,1]], coat: "#e2e8f0", belly: "#ffffff", stripe: null, eyes: "#64748b", trait: "chill", voiceFreq: 510, startOffset: [4.6,-0.1] },
      { id: "yarn7", name: "Yoyo 玩具控", shape: [[0,0],[0,1],[0,2]], coat: "#60a5fa", belly: "#dbeafe", stripe: "#2563eb", eyes: "#1e3a8a", trait: "toy", voiceFreq: 550, startOffset: [-1.7,1.3] },
      { id: "mint7", name: "Mint 薄荷猫窝控", shape: [[0,0],[0,1],[1,1],[1,2]], coat: "#5eead4", belly: "#ccfbf1", stripe: "#0d9488", eyes: "#134e4a", trait: "basket", voiceFreq: 400, startOffset: [4.6,1.4] },
      { id: "pumpkin7", name: "Pumpkin 暴躁黑糖", shape: [[0,0],[0,1]], coat: "#292524", belly: "#44403c", stripe: null, eyes: "#f97316", trait: "grumpy", voiceFreq: 235, startOffset: [4.6,3] },
    ]
  },
  {
    id: 8,
    title: "扫地机器人大危机",
    subtitle: "小心右上角和左下角巡逻的扫地机器人！踩上去会把猫咪吓跑。",
    theme: "living",
    hazardIcon: "🤖",
    hazardMsg: "🤖 哎呀！被扫地机器人吓得弹飞了！",
    rows: 4,
    cols: 5,
    sunCells: [[0,2],[0,3]],
    foodCells: [[3,4]],
    toyCells: [[2,1]],
    hazardCells: [[0,4],[3,0]],
    clutter: [],
    expansion: null,
    hint: "避开 (0,4) 和 (3,0) 的扫地机器人！Bramble 吵吵放左上角，Apricot 放顶排中间 2×2 晒太阳，Toby T 型猫放左侧抱住球，Honey 压住右下小鱼干，Thunder（暴躁）放底部中间远离 Bramble。",
    cats: [
      { id: "bramble8", name: "Bramble 荆棘吵吵", shape: [[0,0],[0,1],[1,0]], coat: "#f97316", belly: "#ffedd5", stripe: "#c2410c", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 650, startOffset: [-1.8,-0.2] },
      { id: "apricot8", name: "Apricot 杏子晒晒", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fcd34d", belly: "#fef3c7", stripe: "#d97706", eyes: "#78350f", trait: "sun", voiceFreq: 460, startOffset: [1.5,-1.5] },
      { id: "toby8", name: "Toby 蓝猫玩球", shape: [[0,1],[1,0],[1,1],[1,2]], coat: "#64748b", belly: "#cbd5e1", stripe: "#334155", eyes: "#38bdf8", trait: "toy", voiceFreq: 420, startOffset: [-1.8,1.8] },
      { id: "honey8", name: "Honey 蜂蜜吃货", shape: [[0,0],[1,0],[2,0]], coat: "#fbbf24", belly: "#fef9c3", stripe: "#b45309", eyes: "#3a261d", trait: "foodie", voiceFreq: 530, startOffset: [5.5,0.2] },
      { id: "thunder8", name: "Thunder 暴躁雷电", shape: [[0,2],[1,0],[1,1],[1,2]], coat: "#1e1b4b", belly: "#4338ca", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 220, startOffset: [1.5,4.3] },
    ]
  },
  {
    id: 9,
    title: "玩具屋大派对（5×5）",
    subtitle: "先清理 3 件杂物，再为 8 只性格迥异的猫咪安排 5×5 大客厅！",
    theme: "cozy",
    rows: 5,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [[4,4]],
    toyCells: [[2,3]],
    hazardCells: [],
    clutter: [
      { id: "c9_1", icon: "🧸", label: "玩偶", row: 1, col: 1 },
      { id: "c9_2", icon: "🩴", label: "拖鞋", row: 2, col: 4 },
      { id: "c9_3", icon: "📦", label: "纸箱", row: 3, col: 2 },
    ],
    expansion: null,
    hint: "先拖走玩偶、拖鞋和纸箱！第一行左 4 格晒太阳，右上角放吵吵；第二行左 2×2 与旁边 L3 贴贴；左下角放暴躁猫远离右上角，右下角压住小鱼干。",
    cats: [
      { id: "sun9", name: "Sol 阳光长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#3a261d", trait: "sun", voiceFreq: 480, startOffset: [0.3,-1.2] },
      { id: "noisy9", name: "Fizz 汽水吵吵", shape: [[0,0],[1,0]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#2563eb", trait: "noisy", voiceFreq: 700, startOffset: [5.4,-0.2] },
      { id: "buddy9a", name: "Momo 桃子", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fda4af", belly: "#ffe4e6", stripe: null, eyes: "#881337", trait: "buddy", buddyId: "buddy9b", voiceFreq: 510, startOffset: [-1.9,-0.2] },
      { id: "buddy9b", name: "Koko 可可", shape: [[0,0],[0,1],[1,0]], coat: "#78350f", belly: "#d6b48c", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "buddy9a", voiceFreq: 390, startOffset: [-1.9,1.8] },
      { id: "toy9", name: "Ziggy 玩具控", shape: [[0,0],[0,1],[1,1]], coat: "#38bdf8", belly: "#e0f2fe", stripe: "#0284c7", eyes: "#0c4a6e", trait: "toy", voiceFreq: 560, startOffset: [5.4,1.2] },
      { id: "grumpy9", name: "Grump 暴躁老大", shape: [[0,0],[1,0],[1,1],[1,2]], coat: "#334155", belly: "#64748b", stripe: "#0f172a", eyes: "#ef4444", trait: "grumpy", voiceFreq: 215, startOffset: [-1.9,3.6] },
      { id: "chill9", name: "Misty 淡定灰", shape: [[0,0],[0,1],[0,2]], coat: "#94a3b8", belly: "#e2e8f0", stripe: null, eyes: "#10b981", trait: "chill", voiceFreq: 430, startOffset: [0.8,5.3] },
      { id: "foodie9", name: "Choco 巧克力吃货", shape: [[0,0],[0,1]], coat: "#92400e", belly: "#fde68a", stripe: null, eyes: "#3a261d", trait: "foodie", voiceFreq: 450, startOffset: [5.4,3.3] },
    ]
  },
  {
    id: 10,
    title: "终极猫猫城堡（大结局）",
    subtitle: "5×5 城堡 + 猫窝扩展 + 扫地机器人：终极 26 格全机制挑战！",
    theme: "living",
    hazardIcon: "🤖",
    hazardMsg: "🤖 被城堡巡逻的扫地机器人吓跑啦！",
    rows: 5,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [[4,4]],
    toyCells: [],
    hazardCells: [[0,4]],
    clutter: [],
    expansion: { id: "basket10", label: "皇家猫窝", cells: [[5,1],[5,2]], startOffset: [-1.9,3.9], placed: false },
    hint: "先将【皇家猫窝】拖到底部虚线槽！第一排左侧 4 格晒太阳，避开 (0,4) 机器人；吵吵放右上区域，暴躁猫放左下角；中排贴贴搭档相邻，底部 L3 踩进皇家猫窝！",
    cats: [
      { id: "sun10", name: "Apollo 太阳神", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#facc15", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 460, startOffset: [0.3,-1.2] },
      { id: "noisy10", name: "Squeak 吱吱吵吵", shape: [[0,0],[0,1],[1,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 710, startOffset: [5.4,-0.1] },
      { id: "buddy10a", name: "Pearl 珍珠", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#f8fafc", belly: "#ffffff", stripe: null, eyes: "#ec4899", trait: "buddy", buddyId: "buddy10b", voiceFreq: 540, startOffset: [-1.9,-0.2] },
      { id: "buddy10b", name: "Onyx 黑曜石", shape: [[0,0],[1,0],[1,1]], coat: "#1f2937", belly: "#4b5563", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "buddy10a", voiceFreq: 350, startOffset: [-1.9,1.8] },
      { id: "grumpy10", name: "Vader 暴躁爵士", shape: [[0,0],[1,0],[1,1]], coat: "#3f3f46", belly: "#52525b", stripe: "#18181b", eyes: "#ef4444", trait: "grumpy", voiceFreq: 210, startOffset: [5.4,1.6] },
      { id: "chill10", name: "Breeze 微风", shape: [[0,0],[0,1],[0,2]], coat: "#93c5fd", belly: "#eff6ff", stripe: "#3b82f6", eyes: "#1e3a8a", trait: "chill", voiceFreq: 480, startOffset: [5.4,3.2] },
      { id: "foodie10", name: "Mochi10 贪吃团", shape: [[0,1],[1,0],[1,1]], coat: "#f472b6", belly: "#fdf2f8", stripe: "#db2777", eyes: "#831843", trait: "foodie", voiceFreq: 570, startOffset: [5.4,4.3] },
      { id: "basket10", name: "Prince 猫窝王子", shape: [[0,1],[1,0],[1,1]], coat: "#a78bfa", belly: "#ede9fe", stripe: "#7c3aed", eyes: "#4c1d95", trait: "basket", voiceFreq: 420, startOffset: [2.6,5.25] },
    ]
  },
  {
    id: 11,
    title: "窗台晒太阳（3×6）",
    subtitle: "狭长的 3×6 飘窗垫！安排日光浴控、玩具控和贴贴搭档。",
    theme: "cozy",
    rows: 3,
    cols: 6,
    sunCells: [[0,0],[0,1],[0,2]],
    foodCells: [],
    toyCells: [[1,4]],
    hazardCells: [],
    clutter: [],
    expansion: null,
    hint: "顶部左 4 格横放太阳长条猫，右上放吵吵；第二排左 2×2 与旁边 L3 贴贴，右侧横放玩具控压住毛线球，右下角放暴躁猫远离右上角。",
    cats: [
      { id: "sun11", name: "Dawn 晨光长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#eab308", eyes: "#713f12", trait: "sun", voiceFreq: 480, startOffset: [0.2,-1.25] },
      { id: "noisy11", name: "Pip11 叽喳吵吵", shape: [[0,0],[0,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 690, startOffset: [6.4,-0.2] },
      { id: "buddy11a", name: "Bean 豆豆", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#78350f", belly: "#d6b48c", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "buddy11b", voiceFreq: 400, startOffset: [-1.8,-0.1] },
      { id: "buddy11b", name: "Toast 吐司", shape: [[0,0],[1,0],[1,1]], coat: "#d6b48c", belly: "#fef3c7", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "buddy11a", voiceFreq: 450, startOffset: [-1.8,2] },
      { id: "toy11", name: "Ballie 球球控", shape: [[0,0],[0,1],[0,2]], coat: "#60a5fa", belly: "#dbeafe", stripe: "#2563eb", eyes: "#0c4a6e", trait: "toy", voiceFreq: 540, startOffset: [6.4,1.1] },
      { id: "grumpy11", name: "Ash 暴躁灰煤球", shape: [[0,0],[0,1]], coat: "#334155", belly: "#64748b", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 230, startOffset: [6.4,2.4] },
    ]
  },
  {
    id: 12,
    title: "杂货间大扫除",
    subtitle: "先移开 3 件杂物，再绕开两处水渍陷阱把 7 只猫塞进 5×5 格子！",
    theme: "living",
    hazardIcon: "💧",
    hazardMsg: "💧 喵呜！踩到湿漉漉的水渍吓跑了！",
    rows: 5,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [],
    toyCells: [[3,3]],
    hazardCells: [[0,4],[4,0]],
    clutter: [
      { id: "c12_1", icon: "📦", label: "快递箱", row: 1, col: 2 },
      { id: "c12_2", icon: "🧹", label: "扫帚", row: 2, col: 1 },
      { id: "c12_3", icon: "👟", label: "球鞋", row: 3, col: 4 },
    ],
    expansion: null,
    hint: "先清理快递箱、扫帚与球鞋，避开 (0,4) 和 (4,0) 的水渍！顶排左 4 格晒太阳，第二排左侧放吵吵，中间与右侧贴贴搭档，右下角放暴躁猫远离吵吵。",
    cats: [
      { id: "sun12", name: "Ray 射线长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#facc15", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#3a261d", trait: "sun", voiceFreq: 460, startOffset: [0.3,-1.2] },
      { id: "noisy12", name: "Chirp 唧唧吵吵", shape: [[0,0],[0,1],[1,0]], coat: "#f97316", belly: "#ffedd5", stripe: "#c2410c", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 670, startOffset: [-1.9,-0.2] },
      { id: "buddy12a", name: "Mochi12 糯米", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fff7ed", belly: "#ffffff", stripe: null, calico: ["#d97706","#292524"], eyes: "#3a261d", trait: "buddy", buddyId: "buddy12b", voiceFreq: 490, startOffset: [5.4,-0.2] },
      { id: "buddy12b", name: "Cocoa 可可条", shape: [[0,0],[1,0],[2,0]], coat: "#78350f", belly: "#d6b48c", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "buddy12a", voiceFreq: 380, startOffset: [5.4,1.9] },
      { id: "chill12", name: "Pebble12 淡定 T 猫", shape: [[0,1],[1,0],[1,1],[2,1]], coat: "#94a3b8", belly: "#cbd5e1", stripe: "#475569", eyes: "#10b981", trait: "chill", voiceFreq: 420, startOffset: [-1.9,1.7] },
      { id: "toy12", name: "Plush 绒绒玩球", shape: [[0,0],[0,1],[1,0]], coat: "#38bdf8", belly: "#e0f2fe", stripe: "#0284c7", eyes: "#0c4a6e", trait: "toy", voiceFreq: 550, startOffset: [0.5,5.2] },
      { id: "grumpy12", name: "Coal 暴躁黑炭", shape: [[0,0],[0,1]], coat: "#1e1b24", belly: "#374151", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 225, startOffset: [5.4,4.1] },
    ]
  },
  {
    id: 13,
    title: "懒人沙发扩展角",
    subtitle: "4×5 主毯不够睡？拖入【舒适猫窝】扩展出 22 格空间！",
    theme: "cozy",
    rows: 4,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [[3,4]],
    toyCells: [],
    hazardCells: [],
    clutter: [],
    expansion: { id: "basket13", label: "舒适猫窝", cells: [[4,2],[4,3]], startOffset: [-1.9,3.3], placed: false },
    hint: "先拖入【舒适猫窝】到底部虚线槽！左上角晒太阳，顶排右侧放吵吵；中间 2×2 与 L3 贴贴；左下角放暴躁猫远离顶排吵吵；右下角放吃货，猫窝里放 2×2 猫窝控！",
    cats: [
      { id: "sun13", name: "Amber 琥珀晒晒", shape: [[0,0],[0,1],[1,0]], coat: "#f59e0b", belly: "#fef3c7", stripe: "#b45309", eyes: "#78350f", trait: "sun", voiceFreq: 470, startOffset: [-1.9,-0.2] },
      { id: "noisy13", name: "Beeper 哔哔吵吵", shape: [[0,0],[0,1],[0,2]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#2563eb", trait: "noisy", voiceFreq: 700, startOffset: [1.5,-1.25] },
      { id: "buddy13a", name: "Olive 橄榄", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#84a98c", belly: "#cad2c5", stripe: "#52796f", eyes: "#f59e0b", trait: "buddy", buddyId: "buddy13b", voiceFreq: 410, startOffset: [-1.9,1.5] },
      { id: "buddy13b", name: "Cream 奶油", shape: [[0,0],[0,1],[1,0]], coat: "#fef3c7", belly: "#ffffff", stripe: null, eyes: "#38bdf8", trait: "buddy", buddyId: "buddy13a", voiceFreq: 530, startOffset: [5.5,-0.2] },
      { id: "grumpy13", name: "Slate 暴躁石板", shape: [[0,0],[1,0],[1,1]], coat: "#475569", belly: "#94a3b8", stripe: "#1e293b", eyes: "#ef4444", trait: "grumpy", voiceFreq: 235, startOffset: [0.1,4.3] },
      { id: "foodie13", name: "Shrimp 虾米吃货", shape: [[0,0],[1,0]], coat: "#fda4af", belly: "#ffe4e6", stripe: "#f43f5e", eyes: "#881337", trait: "foodie", voiceFreq: 560, startOffset: [5.5,1.5] },
      { id: "basket13cat", name: "Fluff 蓬蓬猫窝控", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#c4b5fd", belly: "#ede9fe", stripe: "#8b5cf6", eyes: "#4c1d95", trait: "basket", voiceFreq: 440, startOffset: [5.5,2.9] },
    ]
  },
  {
    id: 14,
    title: "海滨度假村螃蟹阵",
    subtitle: "5×5 沙滩浴巾上横行着 3 只小螃蟹！小心绕开它们安顿 7 只猫。",
    theme: "beach",
    rows: 5,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [],
    toyCells: [[1,3]],
    hazardCells: [[0,4],[2,2],[4,0]],
    clutter: [],
    expansion: null,
    hint: "避开 (0,4)、(2,2)、(4,0) 三只螃蟹！顶排左 4 格晒太阳，第二排左侧放吵吵，第二排右侧横放玩具控；右侧 2×2 与底部 L3 贴贴，右下角放暴躁猫远离吵吵。",
    cats: [
      { id: "sun14", name: "Coral 珊瑚长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fb7185", belly: "#ffe4e6", stripe: "#e11d48", eyes: "#881337", trait: "sun", voiceFreq: 490, startOffset: [0.3,-1.2] },
      { id: "noisy14", name: "Tiki 提基吵吵", shape: [[0,0],[0,1],[1,0]], coat: "#fbbf24", belly: "#fef3c7", stripe: "#d97706", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 680, startOffset: [-1.9,-0.2] },
      { id: "toy14", name: "Wave 海浪玩球", shape: [[0,0],[0,1],[0,2]], coat: "#38bdf8", belly: "#e0f2fe", stripe: "#0284c7", eyes: "#0c4a6e", trait: "toy", voiceFreq: 540, startOffset: [5.4,-0.2] },
      { id: "chill14", name: "Sand 沙沙卷", shape: [[0,1],[1,0],[1,1]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "chill", voiceFreq: 430, startOffset: [-1.9,2] },
      { id: "buddy14a", name: "Shell 贝壳", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#f8fafc", belly: "#ffffff", stripe: null, eyes: "#0ea5e9", trait: "buddy", buddyId: "buddy14b", voiceFreq: 510, startOffset: [5.4,1.2] },
      { id: "buddy14b", name: "Kelp 海带", shape: [[0,1],[1,0],[1,1]], coat: "#52796f", belly: "#84a98c", stripe: "#2f3e46", eyes: "#facc15", trait: "buddy", buddyId: "buddy14a", voiceFreq: 390, startOffset: [0.5,5.2] },
      { id: "grumpy14", name: "Riptide 暴躁暗流", shape: [[0,0],[0,1]], coat: "#1e293b", belly: "#475569", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 220, startOffset: [5.4,3.6] },
    ]
  },
  {
    id: 15,
    title: "超级猫猫大都会（5×6）",
    subtitle: "29 格终极 5×6 巨型地毯！清理杂物、避开扫地机器人，安顿整整 9 只猫！",
    theme: "living",
    hazardIcon: "🤖",
    hazardMsg: "🤖 被大都会巡逻的扫地机器人吓跑啦！",
    rows: 5,
    cols: 6,
    sunCells: [[0,0],[0,1]],
    foodCells: [[4,5]],
    toyCells: [[2,4]],
    hazardCells: [[0,5]],
    clutter: [
      { id: "c15_1", icon: "🧶", label: "毛线团", row: 2, col: 2 },
      { id: "c15_2", icon: "📘", label: "画册", row: 3, col: 4 },
    ],
    expansion: null,
    hint: "先移开毛线团与画册，避开右上角 (0,5) 机器人！顶排左 4 格晒太阳，右上区域放吵吵，左下角放暴躁猫远离吵吵；左中 2×2 与 L3 贴贴，右中横放玩具控，右下角压住小鱼干。",
    cats: [
      { id: "sun15", name: "Helios 太阳长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 460, startOffset: [0.3,-1.2] },
      { id: "noisy15", name: "Siren 警笛吵吵", shape: [[0,0],[1,0],[1,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 710, startOffset: [6.4,-0.2] },
      { id: "buddy15a", name: "Latte15 拿铁", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "buddy15b", voiceFreq: 440, startOffset: [-1.9,-0.2] },
      { id: "buddy15b", name: "Boba15 波霸", shape: [[0,0],[0,1],[1,0]], coat: "#3f3f46", belly: "#e4e4e7", stripe: "#18181b", eyes: "#fbbf24", trait: "buddy", buddyId: "buddy15a", voiceFreq: 400, startOffset: [-1.9,1.8] },
      { id: "toy15", name: "Yarnie 线球控", shape: [[0,0],[0,1],[0,2]], coat: "#60a5fa", belly: "#dbeafe", stripe: "#2563eb", eyes: "#0c4a6e", trait: "toy", voiceFreq: 550, startOffset: [6.4,1.4] },
      { id: "grumpy15", name: "Boss 暴躁大魔王", shape: [[0,0],[1,0],[1,1],[1,2]], coat: "#1e1b24", belly: "#374151", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 210, startOffset: [-1.9,3.7] },
      { id: "chill15a", name: "Cloud15 云朵条", shape: [[0,0],[0,1],[0,2]], coat: "#f8fafc", belly: "#ffffff", stripe: "#cbd5e1", eyes: "#38bdf8", trait: "chill", voiceFreq: 510, startOffset: [0.5,5.2] },
      { id: "foodie15", name: "Sushi 寿司吃货", shape: [[0,0],[0,1],[1,1]], coat: "#fda4af", belly: "#fff1f2", stripe: null, calico: ["#1f2937","#f59e0b"], eyes: "#3a261d", trait: "foodie", voiceFreq: 560, startOffset: [6.4,2.8] },
      { id: "chill15b", name: "Mochi15 小团子", shape: [[0,0],[0,1]], coat: "#a78bfa", belly: "#ede9fe", stripe: "#7c3aed", eyes: "#4c1d95", trait: "chill", voiceFreq: 530, startOffset: [3.6,5.2] },
    ]
  },
  {
    id: 16,
    title: "书房角落（4×6）",
    subtitle: "移开书本和咖啡杯，把 8 只猫咪安顿在 4×6 书房地毯上！",
    theme: "cozy",
    rows: 4,
    cols: 6,
    sunCells: [[0,0],[0,1]],
    foodCells: [[3,5]],
    toyCells: [[1,4]],
    hazardCells: [],
    clutter: [
      { id: "c16_1", icon: "📚", label: "书堆", row: 1, col: 2 },
      { id: "c16_2", icon: "☕", label: "咖啡杯", row: 2, col: 4 },
    ],
    expansion: null,
    hint: "先移开书堆和咖啡杯！顶排左 4 格晒太阳，右上角放吵吵；最底排左侧横放暴躁长条远离吵吵，右下角放吃货压住小鱼干。",
    cats: [
      { id: "sun16", name: "Folio 书页长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 470, startOffset: [0.3,-1.2] },
      { id: "noisy16", name: "Buzz 嗡嗡吵吵", shape: [[0,0],[0,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 700, startOffset: [6.4,-0.2] },
      { id: "buddy16a", name: "Mocha16 摩卡", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#78350f", belly: "#d6b48c", stripe: null, eyes: "#fbbf24", trait: "buddy", buddyId: "buddy16b", voiceFreq: 400, startOffset: [-1.8,-0.2] },
      { id: "buddy16b", name: "Chai 茶茶", shape: [[0,0],[0,1],[1,0]], coat: "#d6b48c", belly: "#fef3c7", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "buddy16a", voiceFreq: 450, startOffset: [-1.8,1.9] },
      { id: "toy16", name: "Ink 墨水玩球", shape: [[0,0],[0,1]], coat: "#60a5fa", belly: "#dbeafe", stripe: "#2563eb", eyes: "#0c4a6e", trait: "toy", voiceFreq: 540, startOffset: [6.4,1] },
      { id: "chill16", name: "Sage 鼠尾草", shape: [[0,0],[0,1],[1,1]], coat: "#84a98c", belly: "#cad2c5", stripe: "#52796f", eyes: "#f59e0b", trait: "chill", voiceFreq: 430, startOffset: [2.2,4.3] },
      { id: "grumpy16", name: "Quill 暴躁羽毛笔", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#334155", belly: "#64748b", stripe: "#0f172a", eyes: "#ef4444", trait: "grumpy", voiceFreq: 215, startOffset: [-1.8,3.3] },
      { id: "foodie16", name: "Cookie 曲奇吃货", shape: [[0,0],[1,0]], coat: "#f472b6", belly: "#fdf2f8", stripe: "#db2777", eyes: "#831843", trait: "foodie", voiceFreq: 560, startOffset: [6.4,2.3] },
    ]
  },
  {
    id: 17,
    title: "阳台花房（水渍+猫窝）",
    subtitle: "绕开两处浇花水渍，拖入【花房猫窝】扩展出 20 格！",
    theme: "living",
    hazardIcon: "💧",
    hazardMsg: "💧 哎呀！踩到花房水渍滑倒了！",
    rows: 4,
    cols: 5,
    sunCells: [[0,0],[0,1]],
    foodCells: [],
    toyCells: [],
    hazardCells: [[0,4],[3,0]],
    clutter: [],
    expansion: { id: "basket17", label: "花房猫窝", cells: [[4,1],[4,2]], startOffset: [-1.9,3.2], placed: false },
    hint: "先拖入【花房猫窝】到底部虚线槽，避开 (0,4) 和 (3,0) 水渍！顶排晒太阳，左中放吵吵，中间与右侧贴贴，右下放暴躁猫，猫窝控 L4 踩进猫窝！",
    cats: [
      { id: "sun17", name: "Fern 蕨叶长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#86efac", belly: "#dcfce7", stripe: "#22c55e", eyes: "#14532d", trait: "sun", voiceFreq: 480, startOffset: [0.3,-1.2] },
      { id: "noisy17", name: "Bee 蜜蜂吵吵", shape: [[0,0],[0,1],[1,0]], coat: "#fbbf24", belly: "#fef3c7", stripe: "#d97706", eyes: "#1d4ed8", trait: "noisy", voiceFreq: 690, startOffset: [-1.9,-0.2] },
      { id: "buddy17a", name: "Lily 百合", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#f8fafc", belly: "#ffffff", stripe: null, eyes: "#ec4899", trait: "buddy", buddyId: "buddy17b", voiceFreq: 520, startOffset: [5.4,-0.2] },
      { id: "buddy17b", name: "Moss 青苔条", shape: [[0,0],[1,0],[2,0]], coat: "#52796f", belly: "#84a98c", stripe: "#2f3e46", eyes: "#facc15", trait: "buddy", buddyId: "buddy17a", voiceFreq: 390, startOffset: [5.4,1.8] },
      { id: "basket17cat", name: "Daisy 雏菊猫窝控", shape: [[0,0],[1,0],[2,0],[2,1]], coat: "#c4b5fd", belly: "#ede9fe", stripe: "#8b5cf6", eyes: "#4c1d95", trait: "basket", voiceFreq: 450, startOffset: [-1.9,1.4] },
      { id: "grumpy17", name: "Thorn 暴躁荆棘", shape: [[0,0],[0,1]], coat: "#1e293b", belly: "#475569", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 225, startOffset: [5.4,3.6] },
    ]
  },
  {
    id: 18,
    title: "珊瑚礁沙滩（5×6）",
    subtitle: "5×6 热带沙滩浴巾上藏着 3 只螃蟹！安排好 8 只度假猫咪。",
    theme: "beach",
    rows: 5,
    cols: 6,
    sunCells: [[0,0],[0,1]],
    foodCells: [[4,5]],
    toyCells: [[2,4]],
    hazardCells: [[0,5],[2,3],[4,0]],
    clutter: [],
    expansion: null,
    hint: "避开 (0,5)、(2,3)、(4,0) 三只螃蟹！顶排左 4 格晒太阳，右上放吵吵；左中 2×2 与 L3 贴贴，右中抱球，右下压小鱼干，最底排中间放暴躁猫！",
    cats: [
      { id: "sun18", name: "Sunny18 晴空长条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 470, startOffset: [0.3,-1.2] },
      { id: "noisy18", name: "Gull 海鸥吵吵", shape: [[0,0],[1,0],[1,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 700, startOffset: [6.4,-0.2] },
      { id: "buddy18a", name: "Star 海星", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fda4af", belly: "#ffe4e6", stripe: "#f43f5e", eyes: "#881337", trait: "buddy", buddyId: "buddy18b", voiceFreq: 510, startOffset: [-1.9,-0.2] },
      { id: "buddy18b", name: "Pebble18 卵石", shape: [[0,0],[0,1],[1,0]], coat: "#94a3b8", belly: "#e2e8f0", stripe: null, eyes: "#10b981", trait: "buddy", buddyId: "buddy18a", voiceFreq: 420, startOffset: [-1.9,1.8] },
      { id: "toy18", name: "Surf 冲浪玩球", shape: [[0,0],[0,1],[1,1]], coat: "#38bdf8", belly: "#e0f2fe", stripe: "#0284c7", eyes: "#0c4a6e", trait: "toy", voiceFreq: 550, startOffset: [6.4,1.3] },
      { id: "chill18a", name: "Tide 潮汐条", shape: [[0,0],[0,1],[0,2]], coat: "#93c5fd", belly: "#eff6ff", stripe: "#3b82f6", eyes: "#1e3a8a", trait: "chill", voiceFreq: 460, startOffset: [-1.9,3.6] },
      { id: "foodie18", name: "CrabCake 蟹饼吃货", shape: [[0,0],[0,1],[1,1],[1,2]], coat: "#f59e0b", belly: "#fef3c7", stripe: "#b45309", eyes: "#3a261d", trait: "foodie", voiceFreq: 520, startOffset: [6.4,3.2] },
      { id: "grumpy18", name: "Reef 暴躁礁石", shape: [[0,0],[0,1],[0,2]], coat: "#334155", belly: "#64748b", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 220, startOffset: [1.5,5.2] },
    ]
  },
  {
    id: 19,
    title: "双重暴躁大作战",
    subtitle: "5×5 地毯上同时有【2 只暴躁猫】和【2 只吵闹猫】，用好隔离带！",
    theme: "living",
    rows: 5,
    cols: 5,
    sunCells: [[0,2],[0,3]],
    foodCells: [],
    toyCells: [],
    hazardCells: [],
    clutter: [],
    expansion: null,
    hint: "把两只吵闹猫分别放在左上角与右上角，中间用太阳猫、淡定 2×2 和贴贴搭档筑起隔离墙，两只暴躁猫安全窝在最底下！",
    cats: [
      { id: "noisy19a", name: "Bell 铃铛吵吵", shape: [[0,0],[0,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 690, startOffset: [-1.8,-0.2] },
      { id: "sun19", name: "Noon 正午太阳", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 480, startOffset: [1.5,-1.5] },
      { id: "noisy19b", name: "Horn 喇叭吵吵", shape: [[0,0],[1,0]], coat: "#f59e0b", belly: "#fef3c7", stripe: "#b45309", eyes: "#2563eb", trait: "noisy", voiceFreq: 720, startOffset: [5.4,-0.2] },
      { id: "chill19a", name: "Pillow 枕头隔音", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#e2e8f0", belly: "#ffffff", stripe: null, eyes: "#64748b", trait: "chill", voiceFreq: 410, startOffset: [-1.8,1.5] },
      { id: "buddy19a", name: "Mochi19 麻薯", shape: [[0,0],[0,1],[0,2]], coat: "#fda4af", belly: "#ffe4e6", stripe: null, eyes: "#881337", trait: "buddy", buddyId: "buddy19b", voiceFreq: 510, startOffset: [5.4,1.6] },
      { id: "buddy19b", name: "Pudding19 布丁", shape: [[0,1],[1,0],[1,1]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "buddy", buddyId: "buddy19a", voiceFreq: 450, startOffset: [5.4,3.1] },
      { id: "grumpy19a", name: "GrumpA 暴躁甲", shape: [[0,0],[1,0],[1,1]], coat: "#3f3f46", belly: "#52525b", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 220, startOffset: [-1.8,3.5] },
      { id: "grumpy19b", name: "GrumpB 暴躁乙", shape: [[0,0],[0,1],[1,1],[1,2]], coat: "#1e1b24", belly: "#374151", stripe: null, eyes: "#f97316", trait: "grumpy", voiceFreq: 205, startOffset: [1,5.2] },
    ]
  },
  {
    id: 20,
    title: "终极猫猫皇宫（6×6 大满贯）",
    subtitle: "34 格 6×6 终极皇宫！清理 3 件杂物、避开 2 台扫地机器人，安顿 10 只猫咪！",
    theme: "cozy",
    hazardIcon: "🤖",
    hazardMsg: "🤖 被皇宫巡逻的扫地机器人吓跑啦！",
    rows: 6,
    cols: 6,
    sunCells: [[0,0],[0,1]],
    foodCells: [[5,5]],
    toyCells: [[2,4]],
    hazardCells: [[0,5],[5,0]],
    clutter: [
      { id: "c20_1", icon: "👑", label: "猫皇冠", row: 2, col: 2 },
      { id: "c20_2", icon: "🧶", label: "毛线球", row: 3, col: 4 },
      { id: "c20_3", icon: "🩴", label: "拖鞋", row: 4, col: 1 },
    ],
    expansion: null,
    hint: "先拖走皇冠、毛线球和拖鞋，避开 (0,5) 与 (5,0) 机器人！顶排左 4 格晒太阳，右上放吵吵；第 5 行左侧横放暴躁长条，右下角放吃货压住小鱼干！",
    cats: [
      { id: "sun20", name: "Sol20 皇宫太阳", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#fde047", belly: "#fef9c3", stripe: "#ca8a04", eyes: "#713f12", trait: "sun", voiceFreq: 460, startOffset: [0.3,-1.2] },
      { id: "noisy20a", name: "Trumpet 小号吵吵", shape: [[0,0],[1,0],[1,1]], coat: "#fb923c", belly: "#ffedd5", stripe: "#ea580c", eyes: "#1e3a8a", trait: "noisy", voiceFreq: 710, startOffset: [6.4,-0.2] },
      { id: "buddy20a", name: "King 国王", shape: [[0,0],[0,1],[1,0],[1,1]], coat: "#f8fafc", belly: "#ffffff", stripe: null, eyes: "#ec4899", trait: "buddy", buddyId: "buddy20b", voiceFreq: 520, startOffset: [-1.9,-0.2] },
      { id: "buddy20b", name: "Queen 王后", shape: [[0,0],[0,1],[1,0]], coat: "#c084fc", belly: "#f3e8ff", stripe: "#9333ea", eyes: "#3b0764", trait: "buddy", buddyId: "buddy20a", voiceFreq: 540, startOffset: [-1.9,1.8] },
      { id: "toy20", name: "Jester 丑角玩球", shape: [[0,0],[0,1],[0,2]], coat: "#38bdf8", belly: "#e0f2fe", stripe: "#0284c7", eyes: "#0c4a6e", trait: "toy", voiceFreq: 560, startOffset: [6.4,1.4] },
      { id: "chill20a", name: "GuardA 卫兵左", shape: [[0,0],[0,1],[0,2]], coat: "#94a3b8", belly: "#cbd5e1", stripe: null, eyes: "#10b981", trait: "chill", voiceFreq: 420, startOffset: [-1.9,3.6] },
      { id: "chill20b", name: "GuardB 卫兵右", shape: [[0,0],[0,1],[0,2]], coat: "#84a98c", belly: "#cad2c5", stripe: "#52796f", eyes: "#f59e0b", trait: "chill", voiceFreq: 440, startOffset: [6.4,2.8] },
      { id: "grumpy20", name: "Duke 暴躁公爵", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#1e1b24", belly: "#374151", stripe: null, eyes: "#ef4444", trait: "grumpy", voiceFreq: 205, startOffset: [-1.9,4.9] },
      { id: "foodie20", name: "Chef 主厨吃货", shape: [[0,0],[0,1],[1,1]], coat: "#fda4af", belly: "#fff1f2", stripe: null, calico: ["#1f2937","#f59e0b"], eyes: "#3a261d", trait: "foodie", voiceFreq: 550, startOffset: [6.4,4.1] },
      { id: "chill20c", name: "Carpet 地毯条", shape: [[0,0],[0,1],[0,2],[0,3]], coat: "#d6b48c", belly: "#f5ebe0", stripe: "#a67c52", eyes: "#451a03", trait: "chill", voiceFreq: 400, startOffset: [1.2,6.2] },
    ]
  },
]

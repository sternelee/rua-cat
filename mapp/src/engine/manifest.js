// 该文件由 scripts/build-assets.mjs 生成，请勿手改。
import { CAT_ASSET_BASE } from "../config";
export const CATS = [
  {
    "id": "kuro",
    "label": "黑猫",
    "tail": "kuro-tail"
  },
  {
    "id": "mugi",
    "label": "橘猫",
    "tail": "mugi-tail"
  },
  {
    "id": "hana",
    "label": "三花猫",
    "tail": "hana-tail"
  },
  {
    "id": "shiro",
    "label": "白猫",
    "tail": "shiro-tail"
  },
  {
    "id": "saba",
    "label": "银色虎斑",
    "tail": "saba-tail"
  },
  {
    "id": "hachi",
    "label": "黑白猫",
    "tail": "hachi-tail"
  },
  {
    "id": "sabi",
    "label": "玳瑁猫",
    "tail": "sabi-tail"
  },
  {
    "id": "gray",
    "label": "灰色猫",
    "tail": "gray-tail"
  },
  {
    "id": "kiji",
    "label": "狸花猫",
    "tail": "kiji-tail"
  },
  {
    "id": "siam",
    "label": "暹罗猫",
    "tail": "siam-tail"
  },
  {
    "id": "ragdoll",
    "label": "布偶猫",
    "tail": "ragdoll-tail"
  },
  {
    "id": "siberian",
    "label": "西伯利亚猫",
    "tail": "siberian-tail"
  },
  {
    "id": "norwegian",
    "label": "挪威森林猫",
    "tail": "norwegian-tail"
  }
];

export const ASSETS = {
  "gray": {
    "width": 1310,
    "height": 807
  },
  "gray-tail": {
    "width": 684,
    "height": 200
  },
  "grip-slim": {
    "width": 1024,
    "height": 1536
  },
  "hachi": {
    "width": 1289,
    "height": 795
  },
  "hachi-tail": {
    "width": 684,
    "height": 200
  },
  "hana": {
    "width": 1244,
    "height": 767
  },
  "hana-tail": {
    "width": 684,
    "height": 200
  },
  "hand-slim": {
    "width": 1024,
    "height": 1536
  },
  "kiji": {
    "width": 1306,
    "height": 805
  },
  "kiji-tail": {
    "width": 684,
    "height": 200
  },
  "kuro": {
    "width": 1244,
    "height": 767
  },
  "kuro-tail": {
    "width": 684,
    "height": 200
  },
  "mugi": {
    "width": 1244,
    "height": 767
  },
  "mugi-tail": {
    "width": 684,
    "height": 200
  },
  "norwegian": {
    "width": 1343,
    "height": 828
  },
  "norwegian-tail": {
    "width": 684,
    "height": 200
  },
  "ragdoll": {
    "width": 1274,
    "height": 785
  },
  "ragdoll-tail": {
    "width": 684,
    "height": 200
  },
  "room": {
    "width": 1517,
    "height": 935
  },
  "sabi": {
    "width": 1310,
    "height": 807
  },
  "sabi-tail": {
    "width": 684,
    "height": 200
  },
  "shiro": {
    "width": 1289,
    "height": 795
  },
  "shiro-tail": {
    "width": 684,
    "height": 200
  },
  "siam": {
    "width": 1313,
    "height": 809
  },
  "siam-tail": {
    "width": 684,
    "height": 200
  },
  "siberian": {
    "width": 1354,
    "height": 835
  },
  "siberian-tail": {
    "width": 684,
    "height": 200
  }
};

export const assetPath = (name) => `${CAT_ASSET_BASE}/${name}.webp`;

export const ICONS = ["cat-small","cat-large","body-thin","body-wide","moon","sun","sound-off","sound-on","adjust","rotate","reload","back"];

export const iconPath = (name, tone) => `${CAT_ASSET_BASE}/icons/${name}-${tone}.png`;

export const thumbPath = (id) => `${CAT_ASSET_BASE}/thumb/${id}.webp`;
